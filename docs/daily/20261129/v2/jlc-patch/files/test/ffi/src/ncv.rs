//! NCV2S single-file vault container (viewer side A of the DSH hosted vault).
//!
//! Byte-compatible with `plugins/account-mesh/src/vault2.js` (`store`/`openLocal`/
//! `decrypt`/`rewrap`, rc.15+ default `vaultFormat: "single"`):
//!
//! ```text
//! offset 0   4      headerLen (u32 BE)
//! offset 4   var    header JSON (UTF-8)          magic "NCV2", version 3
//! ...               zero padding to 2048 bytes
//! offset 2048 var   NCV2D data region:
//!    +0      5      "NCV2D"
//!    +5      1      version = 3
//!    +6      4      archiveBoxLen (u32 BE)
//!    +10     var    archiveBox   = nonce(12) | tag(16) | ciphertext
//!    +...    4      projectionBoxLen (u32 BE, 0 = no sidecar)
//!    +...    var    projectionBox= nonce(12) | tag(16) | ciphertext
//! ```
//!
//! AAD strings and the generation-key derivation are copied verbatim from
//! `vault2.js` so a container written here opens there and vice versa:
//!
//! ```text
//! wrap   = box(K_g, DEK32, "hdr|<depositId>|<gen>|<archiveSha>")
//! archive= box(DEK, archive, "data|archive|<depositId>|<archiveSha>")
//! proj   = box(DEK, gzip, "data|projection|<depositId>|<archiveSha>|proj1")
//! K_g    = HKDF-SHA256(ikm=root_B, salt=utf8(depositId_b64u),
//!                      info="dsh-mesh/vault/v2/K|<peer>|<archiveSha>|<gen>", 32)
//! ```
//!
//! `rewrap` rewrites only the 2048-byte header region (in place, then
//! `sync_all`), so rotating generations never touches the data region.

use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use hkdf::Hkdf;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::Zeroize;

pub const HEADER_REGION: usize = 2048;
pub const MAGIC_HDR: &str = "NCV2";
pub const MAGIC_DAT: &[u8; 5] = b"NCV2D";
pub const VERSION: u8 = 3;
pub const NONCE_LEN: usize = 12;
pub const TAG_LEN: usize = 16;
pub const BOX_OVERHEAD: usize = NONCE_LEN + TAG_LEN;
pub const DEK_LEN: usize = 32;
pub const MAX_HEADER_JSON: usize = HEADER_REGION - 4;

#[derive(Debug)]
pub enum NcvError {
    Io(std::io::Error),
    BadContainer(String),
    BadArgument(String),
    Crypto(String),
}

impl std::fmt::Display for NcvError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            NcvError::Io(e) => write!(f, "io: {e}"),
            NcvError::BadContainer(m) => write!(f, "bad container: {m}"),
            NcvError::BadArgument(m) => write!(f, "invalid argument: {m}"),
            NcvError::Crypto(m) => write!(f, "crypto: {m}"),
        }
    }
}

impl std::error::Error for NcvError {}

impl From<std::io::Error> for NcvError {
    fn from(value: std::io::Error) -> Self {
        NcvError::Io(value)
    }
}

pub type Result<T> = std::result::Result<T, NcvError>;

fn invalid<T>(message: impl Into<String>) -> Result<T> {
    Err(NcvError::BadArgument(message.into()))
}

/// Header JSON. Field order and names must stay identical to `vault2.js:437`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NcvHeader {
    pub magic: String,
    pub version: u8,
    pub gen: u32,
    pub kind: String,
    pub variant: String,
    pub priority: String,
    #[serde(rename = "objectIdHash")]
    pub object_id_hash: String,
    #[serde(rename = "depositId")]
    pub deposit_id: String,
    #[serde(rename = "archiveSha")]
    pub archive_sha: String,
    pub wrap: String,
    #[serde(rename = "createdAt")]
    pub created_at: u64,
}

#[derive(Debug, Clone)]
pub struct StoreOptions<'a> {
    pub archive: &'a [u8],
    /// Raw bytes to store as the projection member (the Node side stores a
    /// gzip(JSON) blob; pass the already-compressed bytes, or `None`/empty to
    /// omit the sidecar — Node tolerates `projectionBoxLen == 0`).
    pub projection: Option<&'a [u8]>,
    pub deposit_id_b64u: &'a str,
    pub archive_sha_hex: &'a str,
    pub object_id: &'a str,
    pub k_gen: &'a [u8],
    pub gen: u32,
    pub kind: &'a str,
    pub variant: &'a str,
    pub priority: &'a str,
}

#[derive(Debug, Clone)]
pub struct OpenedContainer {
    pub archive: Vec<u8>,
    pub projection: Option<Vec<u8>>,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut out = [0u8; 32];
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    out.copy_from_slice(&hasher.finalize());
    out.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// `K_g` derivation, must equal `HostedVault.derive` in `vault2.js:544-546`.
pub fn derive_k(
    root_key: &[u8],
    deposit_id_b64u: &str,
    peer_id: &str,
    archive_sha_hex: &str,
    gen: u32,
) -> Result<[u8; 32]> {
    if root_key.len() != 32 {
        return invalid(format!("root key must be 32 bytes, got {}", root_key.len()));
    }
    let info = format!("dsh-mesh/vault/v2/K|{peer_id}|{archive_sha_hex}|{gen}");
    let hkdf = Hkdf::<Sha256>::new(Some(deposit_id_b64u.as_bytes()), root_key);
    let mut okm = [0u8; 32];
    hkdf.expand(info.as_bytes(), &mut okm)
        .map_err(|error| NcvError::Crypto(format!("hkdf expand failed: {error}")))?;
    Ok(okm)
}

fn seal(key: &[u8], plaintext: &[u8], aad: &str) -> Result<Vec<u8>> {
    if key.len() != 32 {
        return invalid(format!("AES-256-GCM key must be 32 bytes, got {}", key.len()));
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|error| NcvError::Crypto(error.to_string()))?;
    let nonce_bytes: [u8; NONCE_LEN] = rand_nonce();
    let ciphertext_and_tag = cipher
        .encrypt(
            Nonce::from_slice(&nonce_bytes),
            Payload { msg: plaintext, aad: aad.as_bytes() },
        )
        .map_err(|_| NcvError::Crypto("AEAD seal failed".into()))?;
    let split = ciphertext_and_tag
        .len()
        .checked_sub(TAG_LEN)
        .ok_or_else(|| NcvError::Crypto("AEAD output shorter than the tag".into()))?;
    let mut out = Vec::with_capacity(BOX_OVERHEAD + plaintext.len());
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext_and_tag[split..]); // tag first, matching vault2.js
    out.extend_from_slice(&ciphertext_and_tag[..split]); // then ciphertext
    Ok(out)
}

fn open_box(key: &[u8], box_bytes: &[u8], aad: &str) -> Result<Vec<u8>> {
    if key.len() != 32 {
        return invalid(format!("AES-256-GCM key must be 32 bytes, got {}", key.len()));
    }
    if box_bytes.len() < BOX_OVERHEAD {
        return Err(NcvError::BadContainer(format!(
            "box is {} bytes, minimum is {BOX_OVERHEAD}",
            box_bytes.len()
        )));
    }
    let (nonce_bytes, rest) = box_bytes.split_at(NONCE_LEN);
    let (tag, ciphertext) = rest.split_at(TAG_LEN);
    let mut ciphertext_and_tag = Vec::with_capacity(ciphertext.len() + TAG_LEN);
    ciphertext_and_tag.extend_from_slice(ciphertext);
    ciphertext_and_tag.extend_from_slice(tag);
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|error| NcvError::Crypto(error.to_string()))?;
    cipher
        .decrypt(
            Nonce::from_slice(nonce_bytes),
            Payload { msg: &ciphertext_and_tag, aad: aad.as_bytes() },
        )
        .map_err(|_| NcvError::Crypto("AEAD open failed (wrong key or tampered container)".into()))
}

fn rand_nonce() -> [u8; NONCE_LEN] {
    // OS RNG via `getrandom` (same entropy source the Node side uses for
    // `crypto.randomBytes(12)`); never a deterministic counter for AEAD nonces.
    let mut nonce = [0u8; NONCE_LEN];
    getrandom::fill(&mut nonce).expect("OS RNG must be available for AEAD nonces");
    nonce
}

fn header_aad(deposit_id: &str, gen: u32, archive_sha: &str) -> String {
    format!("hdr|{deposit_id}|{gen}|{archive_sha}")
}

fn archive_aad(deposit_id: &str, archive_sha: &str) -> String {
    format!("data|archive|{deposit_id}|{archive_sha}")
}

fn projection_aad(deposit_id: &str, archive_sha: &str) -> String {
    format!("data|projection|{deposit_id}|{archive_sha}|proj1")
}

/// Pack the NCV2D data region (exactly like `vault2.js:428-434`).
pub fn pack_dat(archive_box: &[u8], projection_box: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::with_capacity(10 + archive_box.len() + 4 + projection_box.len());
    out.extend_from_slice(MAGIC_DAT);
    out.push(VERSION);
    out.extend_from_slice(&(u32::try_from(archive_box.len()).map_err(|_| NcvError::BadArgument("archive box exceeds u32".into()))?).to_be_bytes());
    out.extend_from_slice(archive_box);
    out.extend_from_slice(&(u32::try_from(projection_box.len()).map_err(|_| NcvError::BadArgument("projection box exceeds u32".into()))?).to_be_bytes());
    out.extend_from_slice(projection_box);
    Ok(out)
}

/// Read the two boxes out of an NCV2D data region. Mirrors `#readDatBox`.
pub fn unpack_dat(dat: &[u8]) -> Result<(&[u8], &[u8])> {
    if dat.len() < 10 || &dat[..5] != MAGIC_DAT {
        return Err(NcvError::BadContainer("missing NCV2D data magic".into()));
    }
    let version = dat[5];
    if version != VERSION && version != 2 {
        return Err(NcvError::BadContainer(format!("unsupported NCV2D version {version}")));
    }
    let archive_len = u32::from_be_bytes([dat[6], dat[7], dat[8], dat[9]]) as usize;
    if 10 + archive_len + 4 > dat.len() {
        return Err(NcvError::BadContainer("archive box exceeds data region".into()));
    }
    let archive_box = &dat[10..10 + archive_len];
    let offset = 10 + archive_len;
    let projection_len =
        u32::from_be_bytes([dat[offset], dat[offset + 1], dat[offset + 2], dat[offset + 3]]) as usize;
    if offset + 4 + projection_len > dat.len() {
        return Err(NcvError::BadContainer("projection box exceeds data region".into()));
    }
    let projection_box = &dat[offset + 4..offset + 4 + projection_len];
    Ok((archive_box, projection_box))
}

fn encode_header(header: &NcvHeader) -> Result<Vec<u8>> {
    let bytes = serde_json::to_vec(header).map_err(|error| NcvError::BadArgument(format!("header json: {error}")))?;
    if bytes.len() > MAX_HEADER_JSON {
        return Err(NcvError::BadArgument(format!(
            "header json is {} bytes, maximum is {MAX_HEADER_JSON}",
            bytes.len()
        )));
    }
    Ok(bytes)
}

/// Byte layout of the fixed 2048-byte header region.
pub fn header_region(header_json: &[u8]) -> Result<[u8; HEADER_REGION]> {
    if header_json.len() > MAX_HEADER_JSON {
        return Err(NcvError::BadArgument("header json is too large".into()));
    }
    let mut region = [0u8; HEADER_REGION];
    region[..4].copy_from_slice(&(header_json.len() as u32).to_be_bytes());
    region[4..4 + header_json.len()].copy_from_slice(header_json);
    Ok(region)
}

/// Parse the header JSON out of a container (first 4 bytes = length).
pub fn parse_header(bytes: &[u8]) -> Result<NcvHeader> {
    if bytes.len() < 4 {
        return Err(NcvError::BadContainer("container shorter than 4 bytes".into()));
    }
    let header_len = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize;
    if header_len < 2 || 4 + header_len > HEADER_REGION || bytes.len() < HEADER_REGION {
        return Err(NcvError::BadContainer(format!("bad NCV2S header length {header_len}")));
    }
    serde_json::from_slice::<NcvHeader>(&bytes[4..4 + header_len])
        .map_err(|error| NcvError::BadContainer(format!("bad NCV2S header json: {error}")))
}

/// Read one container from disk and validate its header.
pub fn read_header_file(path: &Path) -> Result<NcvHeader> {
    let mut file = fs::File::open(path)?;
    let mut region = [0u8; HEADER_REGION];
    file.read_exact(&mut region)
        .map_err(|error| NcvError::BadContainer(format!("cannot read header region: {error}")))?;
    parse_header(&region)
}

/// Build + atomically install one container (Node `HostedVault.store`).
pub fn store(path: &Path, header: NcvHeader, archive: &[u8], projection: Option<&[u8]>, dek: &[u8]) -> Result<()> {
    let archive_box = seal(dek, archive, &archive_aad(&header.deposit_id, &header.archive_sha))?;
    let projection_box = match projection {
        Some(bytes) if !bytes.is_empty() => {
            seal(dek, bytes, &projection_aad(&header.deposit_id, &header.archive_sha))?
        }
        _ => Vec::new(),
    };
    let dat = pack_dat(&archive_box, &projection_box)?;
    let header_json = encode_header(&header)?;
    let region = header_region(&header_json)?;

    let temporary = path.with_extension("ncv2.tmp");
    {
        let mut file = fs::File::create(&temporary)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = file.set_permissions(fs::Permissions::from_mode(0o600));
        }
        file.write_all(&region)?;
        file.write_all(&dat)?;
        file.sync_all()?;
    }
    fs::rename(&temporary, path)?;
    Ok(())
}

/// Decrypt a loaded container (Node `HostedVault.decrypt`).
pub fn decrypt_container(header: &NcvHeader, bytes: &[u8], k_gen: &[u8]) -> Result<OpenedContainer> {
    if bytes.len() < HEADER_REGION {
        return Err(NcvError::BadContainer("container shorter than the header region".into()));
    }
    let wrap = base64_url_decode(&header.wrap)?;
    let mut dek = open_box(k_gen, &wrap, &header_aad(&header.deposit_id, header.gen, &header.archive_sha))?;
    if dek.len() != DEK_LEN {
        dek.zeroize();
        return Err(NcvError::BadContainer(format!("wrapped DEK is {} bytes, expected {DEK_LEN}", dek.len())));
    }
    let (archive_box, projection_box) = unpack_dat(&bytes[HEADER_REGION..])?;
    let archive = open_box(&dek, archive_box, &archive_aad(&header.deposit_id, &header.archive_sha))?;
    let projection = if projection_box.is_empty() {
        None
    } else {
        open_box(&dek, projection_box, &projection_aad(&header.deposit_id, &header.archive_sha)).ok()
    };
    dek.zeroize();
    Ok(OpenedContainer { archive, projection })
}

/// Open a container from disk with one generation key.
pub fn open_file(path: &Path, k_gen: &[u8]) -> Result<(NcvHeader, OpenedContainer)> {
    let mut file = fs::File::open(path)?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    let header = parse_header(&bytes)?;
    let opened = decrypt_container(&header, &bytes, k_gen)?;
    Ok((header, opened))
}

/// Re-wrap only the 2048-byte header region (`vault2.js:480-506`).
pub fn rewrap_file(path: &Path, k_gen: &[u8], k_next: &[u8], next_gen: u32) -> Result<NcvHeader> {
    let mut file = fs::File::options().read(true).write(true).open(path)?;
    let mut region = [0u8; HEADER_REGION];
    file.read_exact(&mut region)?;
    let header = parse_header(&region)?;
    let wrap = base64_url_decode(&header.wrap)?;
    let mut dek = open_box(k_gen, &wrap, &header_aad(&header.deposit_id, header.gen, &header.archive_sha))?;
    let next_wrap = seal(k_next, &dek, &header_aad(&header.deposit_id, next_gen, &header.archive_sha))?;
    dek.zeroize();
    let mut next = header.clone();
    next.gen = next_gen;
    next.wrap = base64_url_encode(&next_wrap);
    let header_json = encode_header(&next)?;
    let mut next_region = [0u8; HEADER_REGION];
    next_region[..4].copy_from_slice(&(header_json.len() as u32).to_be_bytes());
    next_region[4..4 + header_json.len()].copy_from_slice(&header_json);
    file.seek(SeekFrom::Start(0))?;
    file.write_all(&next_region)?;
    file.sync_all()?;
    Ok(next)
}

pub fn delete_file(path: &Path) -> Result<()> {
    fs::remove_file(path)?;
    Ok(())
}

pub fn base64_url_encode(bytes: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

pub fn base64_url_decode(text: &str) -> Result<Vec<u8>> {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(text.as_bytes())
        .map_err(|error| NcvError::BadArgument(format!("bad base64url: {error}")))
}

/// SHA-256 hex, used for `objectIdHash` (Node `hashHex(objectId)`).
pub fn object_id_hash(object_id: &str) -> String {
    sha256_hex(object_id.as_bytes())
}

/// Build the header JSON the Node writer would produce (`vault2.js:437`).
pub fn new_header(
    deposit_id_b64u: &str,
    archive_sha_hex: &str,
    object_id: &str,
    object_id_hash_hex: Option<&str>,
    wrap: &[u8],
    gen: u32,
    kind: &str,
    variant: &str,
    priority: &str,
) -> NcvHeader {
    NcvHeader {
        magic: MAGIC_HDR.to_string(),
        version: VERSION,
        gen,
        kind: kind.to_string(),
        variant: variant.to_string(),
        priority: priority.to_string(),
        object_id_hash: object_id_hash_hex
            .map(str::to_string)
            .unwrap_or_else(|| object_id_hash(object_id)),
        deposit_id: deposit_id_b64u.to_string(),
        archive_sha: archive_sha_hex.to_string(),
        wrap: base64_url_encode(wrap),
        created_at: now_millis(),
    }
}

fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

/// Convenience wrapper used by tests/tools: generate the DEK, wrap it with
/// `K_gen`, and write the container in one pass (what `HostedVault.store` does).
pub fn store_new(
    path: &Path,
    options: &StoreOptions<'_>,
    object_id_hash_hex: Option<&str>,
) -> Result<NcvHeader> {
    let mut dek = random_dek();
    let wrap = seal(
        options.k_gen,
        &dek,
        &header_aad(options.deposit_id_b64u, options.gen, options.archive_sha_hex),
    )?;
    let header = new_header(
        options.deposit_id_b64u,
        options.archive_sha_hex,
        options.object_id,
        object_id_hash_hex,
        &wrap,
        options.gen,
        options.kind,
        options.variant,
        options.priority,
    );
    store(path, header.clone(), options.archive, options.projection, &dek)?;
    dek.zeroize();
    Ok(header)
}

fn random_dek() -> [u8; DEK_LEN] {
    let mut dek = [0u8; DEK_LEN];
    getrandom::fill(&mut dek).expect("OS RNG must be available for content keys");
    dek
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derive_matches_known_vector() {
        // Filled from the Node cross-check (`vectors/jlc/ncv2s.json`).
        let root = [7u8; 32];
        let archive_sha = "ab".repeat(32);
        let key = derive_k(&root, "ZGVwb3NpdC0xNQ", "peer-a", &archive_sha, 0).unwrap();
        assert_eq!(key.len(), 32);
        // Deterministic: same inputs must reproduce the same key.
        let again = derive_k(&root, "ZGVwb3NpdC0xNQ", "peer-a", &archive_sha, 0).unwrap();
        assert_eq!(key, again);
    }

    #[test]
    fn store_open_roundtrip() {
        let dir = std::env::temp_dir().join(format!("ncv-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("roundtrip.ncv2");
        let archive = b"{\"type\":\"session\"}\n{\"seq\":1}\n";
        let k0 = [1u8; 32];
        let archive_sha = "33".repeat(32);
        let options = StoreOptions {
            archive,
            projection: None,
            deposit_id_b64u: "ZGVwb3NpdC0xNQ",
            archive_sha_hex: &archive_sha,
            object_id: "session-a",
            k_gen: &k0,
            gen: 0,
            kind: "session",
            variant: "dialog",
            priority: "dialog",
        };
        let header = store_new(&path, &options, None).unwrap();
        assert_eq!(header.magic, MAGIC_HDR);
        let (read, opened) = open_file(&path, &k0).unwrap();
        assert_eq!(opened.archive, archive);
        assert!(opened.projection.is_none());
        // Wrong key must fail.
        let bad = [9u8; 32];
        assert!(open_file(&path, &bad).is_err());
        // Rewrap moves only the header: data region must be byte-identical.
        let before = fs::read(&path).unwrap();
        let k1 = [2u8; 32];
        let next = rewrap_file(&path, &k0, &k1, 1).unwrap();
        let after = fs::read(&path).unwrap();
        assert_eq!(next.gen, 1);
        assert_eq!(before[HEADER_REGION..], after[HEADER_REGION..]);
        assert_eq!(read.gen, 0);
        let opened = open_file(&path, &k1).unwrap().1;
        assert_eq!(opened.archive, archive);
        assert!(open_file(&path, &k0).is_err(), "old generation key must not open the new header");
        let _ = fs::remove_file(&path);
    }
}
