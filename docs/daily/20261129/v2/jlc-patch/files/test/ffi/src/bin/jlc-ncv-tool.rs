//! `jlc-ncv-tool` — development/vector driver for the JLC1 + NCV2S modules.
//!
//! It exists so the dsh (Node) side and the mobile (Rust) side can exchange
//! golden vectors without a device: the Node cross-check script shells out to
//! this binary. It is NOT shipped inside the mobile apps.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::process::ExitCode;

use jlc::ncv;
use jlc_core as core;

fn usage() {
    eprintln!(
        "usage: jlc-ncv-tool <command> [--flag value ...]\n\
commands:\n\
  version\n\
  sha256 --in <file>\n\
  encode --in <jsonl> --out <jlc> [--priority dialog|layered|none]\n\
  decode --in <jlc> --out <jsonl>\n\
  manifest --in <jlc>\n\
  inspect --in <jlc>\n\
  scan --in <jlc>\n\
  block --in <jlc> --id <n> --out <file>\n\
  derive --root-key <32-byte hex> --deposit-id <b64u> --peer <id> --archive-sha <hex> --gen <n>\n\
  store --archive <file> --out <ncv2> --deposit-id <b64u> --archive-sha <hex> --key <b64u> --gen <n>\n\
        [--projection <file>] [--object-id <id>] [--kind session] [--variant dialog] [--priority dialog]\n\
  read-header --file <ncv2>\n\
  open --file <ncv2> --key <b64u> --archive-out <file> [--projection-out <file>]\n\
  rewrap --file <ncv2> --key <b64u> --next-key <b64u> --next-gen <n>"
    );
}

fn args() -> (String, HashMap<String, String>) {
    let mut flags = HashMap::new();
    let mut positional = Vec::new();
    let mut previous: Option<String> = None;
    for value in std::env::args().skip(1) {
        if let Some(key) = previous.take() {
            flags.insert(key, value);
        } else if let Some(name) = value.strip_prefix("--") {
            previous = Some(name.to_string());
        } else {
            positional.push(value);
        }
    }
    (positional.first().cloned().unwrap_or_default(), flags)
}

fn flag<'a>(flags: &'a HashMap<String, String>, key: &str) -> Result<&'a str, String> {
    flags.get(key).map(String::as_str).ok_or_else(|| format!("missing --{key}"))
}

fn flag_or<'a>(flags: &'a HashMap<String, String>, key: &str, default: &'a str) -> &'a str {
    flags.get(key).map(String::as_str).unwrap_or(default)
}

fn path(flags: &HashMap<String, String>, key: &str) -> Result<PathBuf, String> {
    Ok(PathBuf::from(flag(flags, key)?))
}

fn hex32(text: &str) -> Result<Vec<u8>, String> {
    let bytes = text.trim();
    if bytes.len() != 64 {
        return Err(format!("expected 64 hex characters (32 bytes), got {}", bytes.len()));
    }
    (0..32)
        .map(|index| u8::from_str_radix(&bytes[index * 2..index * 2 + 2], 16).map_err(|error| error.to_string()))
        .collect()
}

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn priority_value(text: &str) -> Result<u8, String> {
    match text {
        "dialog" => Ok(0),
        "layered" => Ok(1),
        "none" => Ok(2),
        other => Err(format!("unknown priority {other}")),
    }
}

fn main() -> ExitCode {
    let (command, flags) = args();
    let result: Result<String, String> = match command.as_str() {
        "version" => Ok(format!("jlc-ffi 0.1.0 jlc1 ncv{}", ncv::VERSION)),
        "sha256" => path(&flags, "in").and_then(|input| {
            fs::read(input)
                .map_err(|error| error.to_string())
                .map(|bytes| sha256_hex(&bytes))
        }),
        "encode" => (|| {
            let input = fs::read(path(&flags, "in")?).map_err(|error| error.to_string())?;
            let priority = priority_value(flag_or(&flags, "priority", "dialog"))?;
            let scheme = match priority {
                0 => core::PriorityScheme::dialog_only(),
                1 => core::PriorityScheme::default_dialog_first(),
                _ => core::PriorityScheme::none(),
            };
            let options = core::EncodeOptions { priority: scheme, ..Default::default() };
            let encoded = core::encode(&input, &options).map_err(|error| error.to_string())?;
            fs::write(path(&flags, "out")?, &encoded.bytes).map_err(|error| error.to_string())?;
            Ok(format!(
                "{{\"archive\":{},\"records\":{},\"blocks\":{},\"archiveSha\":\"{}\"}}",
                encoded.bytes.len(),
                encoded.stats.records,
                encoded.stats.blocks,
                sha256_hex(&encoded.bytes)
            ))
        })(),
        "decode" => (|| {
            let input = fs::read(path(&flags, "in")?).map_err(|error| error.to_string())?;
            let bytes = core::decode(&input).map_err(|error| error.to_string())?;
            fs::write(path(&flags, "out")?, &bytes).map_err(|error| error.to_string())?;
            Ok(format!("{{\"jsonl\":{}}}", bytes.len()))
        })(),
        "manifest" => (|| {
            let input = fs::read(path(&flags, "in")?).map_err(|error| error.to_string())?;
            let info = core::inspect(&input).map_err(|error| error.to_string())?;
            let ranges = core::block_ranges(&input).map_err(|error| error.to_string())?;
            let blocks: Vec<String> = info
                .blocks
                .iter()
                .enumerate()
                .map(|(index, block)| {
                    format!(
                        "{{\"id\":{},\"prio\":{},\"firstRecord\":{},\"records\":{},\"uncompressed\":{},\"compressed\":{},\"firstSeq\":{},\"lastSeq\":{},\"progressCode\":{},\"offset\":{}}}",
                        block.id,
                        block.prio,
                        block.first_record,
                        block.records,
                        block.uncompressed_bytes,
                        block.compressed_bytes,
                        block.first_seq,
                        block.last_seq,
                        block.progress_code,
                        ranges.get(index).map(|(_, offset, _)| *offset).unwrap_or(0)
                    )
                })
                .collect();
            Ok(format!(
                "{{\"version\":{},\"records\":{},\"blocks\":{},\"uncompressed\":{},\"archive\":{},\"dictionary\":{},\"blocksDetail\":[{}]}}",
                info.version,
                info.total_records,
                info.total_blocks,
                info.total_uncompressed,
                info.compressed_bytes,
                info.dictionary_bytes,
                blocks.join(",")
            ))
        })(),
        "inspect" => (|| {
            let input = fs::read(path(&flags, "in")?).map_err(|error| error.to_string())?;
            core::inspect(&input)
                .map(|info| {
                    format!(
                        "{{\"version\":{},\"codec\":\"{}\",\"flags\":{},\"source\":\"{}\",\"records\":{},\"blocks\":{},\"uncompressed\":{},\"archive\":{},\"header\":{},\"dictionary\":{}}}",
                        info.version,
                        info.codec,
                        info.flags,
                        info.source_kind,
                        info.total_records,
                        info.total_blocks,
                        info.total_uncompressed,
                        info.compressed_bytes,
                        info.header_bytes,
                        info.dictionary_bytes
                    )
                })
                .map_err(|error| error.to_string())
        })(),
        "scan" => (|| {
            let input = fs::read(path(&flags, "in")?).map_err(|error| error.to_string())?;
            let scan = core::scan_truncated(&input).map_err(|error| error.to_string())?;
            Ok(format!(
                "{{\"totalBlocks\":{},\"availableBlocks\":{},\"missingBlockIds\":{:?},\"tornBlock\":{},\"bytesPresent\":{}}}",
                scan.total_blocks,
                scan.available_blocks,
                scan.missing_block_ids,
                scan.torn_block.map(|id| id.to_string()).unwrap_or_else(|| "null".into()),
                scan.bytes_present
            ))
        })(),
        "block" => (|| {
            let input = fs::read(path(&flags, "in")?).map_err(|error| error.to_string())?;
            let id: u32 = flag(&flags, "id")?.parse().map_err(|error| format!("bad --id: {error}"))?;
            let ranges = core::block_ranges(&input).map_err(|error| error.to_string())?;
            let (_, offset, length) = ranges
                .into_iter()
                .find(|(block_id, _, _)| *block_id == id)
                .ok_or_else(|| format!("block {id} does not exist"))?;
            let start = offset as usize;
            let end = start + length as usize;
            if end > input.len() {
                return Err("block range exceeds archive".to_string());
            }
            fs::write(path(&flags, "out")?, &input[start..end]).map_err(|error| error.to_string())?;
            Ok(format!(
                "{{\"block\":{},\"bytes\":{},\"sha256\":\"{}\"}}",
                id,
                end - start,
                sha256_hex(&input[start..end])
            ))
        })(),
        "derive" => (|| {
            let root = hex32(flag(&flags, "root-key")?)?;
            let gen: u32 = flag(&flags, "gen")?.parse().map_err(|error| format!("bad --gen: {error}"))?;
            let key = ncv::derive_k(
                &root,
                flag(&flags, "deposit-id")?,
                flag(&flags, "peer")?,
                flag(&flags, "archive-sha")?,
                gen,
            )
            .map_err(|error| error.to_string())?;
            Ok(ncv::base64_url_encode(&key))
        })(),
        "store" => (|| {
            let archive = fs::read(path(&flags, "archive")?).map_err(|error| error.to_string())?;
            let projection = match flags.get("projection") {
                Some(value) => Some(fs::read(value).map_err(|error| error.to_string())?),
                None => None,
            };
            let gen: u32 = flag(&flags, "gen")?.parse().map_err(|error| format!("bad --gen: {error}"))?;
            let key = ncv::base64_url_decode(flag(&flags, "key")?).map_err(|error| error.to_string())?;
            let options = ncv::StoreOptions {
                archive: &archive,
                projection: projection.as_deref(),
                deposit_id_b64u: flag(&flags, "deposit-id")?,
                archive_sha_hex: flag(&flags, "archive-sha")?,
                object_id: flag_or(&flags, "object-id", "session"),
                k_gen: &key,
                gen,
                kind: flag_or(&flags, "kind", "session"),
                variant: flag_or(&flags, "variant", "dialog"),
                priority: flag_or(&flags, "priority", "dialog"),
            };
            let header = ncv::store_new(&path(&flags, "out")?, &options, None).map_err(|error| error.to_string())?;
            serde_json::to_string(&header).map_err(|error| error.to_string())
        })(),
        "read-header" => (|| {
            let header = ncv::read_header_file(&path(&flags, "file")?).map_err(|error| error.to_string())?;
            serde_json::to_string(&header).map_err(|error| error.to_string())
        })(),
        "open" => (|| {
            let file = path(&flags, "file")?;
            let key = ncv::base64_url_decode(flag(&flags, "key")?).map_err(|error| error.to_string())?;
            let (header, opened) = ncv::open_file(&file, &key).map_err(|error| error.to_string())?;
            fs::write(path(&flags, "archive-out")?, &opened.archive).map_err(|error| error.to_string())?;
            if let Some(projection_out) = flags.get("projection-out") {
                match &opened.projection {
                    Some(bytes) => fs::write(projection_out, bytes).map_err(|error| error.to_string())?,
                    None => {
                        return Err("container has no projection member".to_string());
                    }
                }
            }
            let payload = serde_json::json!({
                "gen": header.gen,
                "archiveSha": header.archive_sha,
                "archive": opened.archive.len(),
                "projection": opened.projection.as_ref().map(Vec::len).unwrap_or(0),
                "header": header,
            });
            serde_json::to_string(&payload).map_err(|error| error.to_string())
        })(),
        "rewrap" => (|| {
            let file = path(&flags, "file")?;
            let key = ncv::base64_url_decode(flag(&flags, "key")?).map_err(|error| error.to_string())?;
            let next_key = ncv::base64_url_decode(flag(&flags, "next-key")?).map_err(|error| error.to_string())?;
            let next_gen: u32 = flag(&flags, "next-gen")?.parse().map_err(|error| format!("bad --next-gen: {error}"))?;
            let header = ncv::rewrap_file(&file, &key, &next_key, next_gen).map_err(|error| error.to_string())?;
            serde_json::to_string(&header).map_err(|error| error.to_string())
        })(),
        other => {
            usage();
            eprintln!("unknown command: {other}");
            return ExitCode::from(2);
        }
    };
    match result {
        Ok(output) => {
            println!("{output}");
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("error: {error}");
            ExitCode::from(1)
        }
    }
}
