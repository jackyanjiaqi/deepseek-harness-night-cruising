//! `jlc-ffi` — C ABI for the JLC1 JSONL container and the NCV2S vault container.
//!
//! Two consumers:
//!
//! * **Flutter/Dart** loads `libjlc.so` and calls the `#[no_mangle] extern "C"`
//!   functions in this module through `dart:ffi`.
//! * **Tauri/Rust** depends on the `rlib` target and calls [`jlc`] / [`ncv`]
//!   directly (no FFI hop).
//!
//! ## C ABI contract
//!
//! - Input buffers are caller-owned and only borrowed for the duration of the
//!   call; the pointer is never retained.
//! - Output buffers are wrapped in [`JlcBytes`]. The caller MUST hand them back
//!   to [`jlc_bytes_free`] unchanged (`ptr` + `len`). Freeing with `free()` is
//!   undefined behaviour.
//! - Every entry point catches panics and returns [`ERR_PANIC`] instead of
//!   unwinding across the FFI boundary; the last message is readable through
//!   [`jlc_last_error`] (thread-local, so it is safe to call from any thread).
//! - All functions are synchronous and blocking; mobile callers should call the
//!   heavy ones off the UI thread (Dart: `Isolate.run`, Kotlin: `Dispatchers.Default`).
//!
//! `#![forbid(unsafe_code)]` is deliberately not used here (this is the FFI
//! boundary), but every pointer operation is contained in a small number of
//! helpers and the core codec crate remains `#![forbid(unsafe_code)]`.

#![deny(unsafe_op_in_unsafe_fn)]
#![allow(clippy::missing_safety_doc)]

use std::cell::RefCell;
use std::ffi::CStr;
use std::os::raw::{c_char, c_int, c_void};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::Path;
use std::slice;

pub mod ncv;

/// Borrowed/owned byte view shared with C. `ptr` may be null iff `len == 0`.
#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct JlcBytes {
    pub ptr: *mut u8,
    pub len: usize,
}

pub const OK: c_int = 0;
pub const ERR_NULL: c_int = -1;
pub const ERR_IO: c_int = -2;
pub const ERR_CORRUPT: c_int = -3;
pub const ERR_TRUNCATED: c_int = -4;
pub const ERR_UNSUPPORTED: c_int = -5;
pub const ERR_INVALID: c_int = -6;
pub const ERR_CODEC: c_int = -7;
pub const ERR_PANIC: c_int = -8;
pub const ERR_CRYPTO: c_int = -9;

/// Mirrors `jlc_progress_cb` in `include/jlc.h`.
pub type JlcProgressCallback =
    Option<unsafe extern "C" fn(done: u32, total: u32, phase: u32, user_data: *mut c_void)>;

/* phase values for the progress callback */
pub const PHASE_DIALOG: u32 = 0; // dialog layer decoded / dialog bytes ready
pub const PHASE_FULL: u32 = 1; // whole archive decoded
pub const PHASE_ENCODE_START: u32 = 2; // encode begins (single-pass core: no intra-call hook)
pub const PHASE_ENCODE_END: u32 = 3; // encode finished

thread_local! {
    static LAST_ERROR: RefCell<String> = const { RefCell::new(String::new()) };
}

fn set_error(message: impl Into<String>) {
    LAST_ERROR.with(|slot| *slot.borrow_mut() = message.into());
}

fn take_error() -> String {
    LAST_ERROR.with(|slot| slot.borrow().clone())
}

fn clear_error() {
    LAST_ERROR.with(|slot| slot.borrow_mut().clear());
}

fn guard(body: impl FnOnce() -> c_int) -> c_int {
    clear_error();
    match catch_unwind(AssertUnwindSafe(body)) {
        Ok(code) => code,
        Err(payload) => {
            let message = payload
                .downcast_ref::<&str>()
                .map(|text| (*text).to_string())
                .or_else(|| payload.downcast_ref::<String>().cloned())
                .unwrap_or_else(|| "unknown panic".to_string());
            set_error(format!("panic caught at the FFI boundary: {message}"));
            ERR_PANIC
        }
    }
}

fn core_code(error: &jlc_core::Error) -> c_int {
    use jlc_core::Error;
    set_error(error.to_string());
    match error {
        Error::Io(_) => ERR_IO,
        Error::Corrupt(_) => ERR_CORRUPT,
        Error::Truncated(_) => ERR_TRUNCATED,
        Error::Unsupported(_) => ERR_UNSUPPORTED,
        Error::InvalidArgument(_) => ERR_INVALID,
        Error::Codec(_) => ERR_CODEC,
    }
}

fn ncv_code(error: &ncv::NcvError) -> c_int {
    use ncv::NcvError;
    set_error(error.to_string());
    match error {
        NcvError::Io(_) => ERR_IO,
        NcvError::BadContainer(_) => ERR_CORRUPT,
        NcvError::BadArgument(_) => ERR_INVALID,
        NcvError::Crypto(_) => ERR_CRYPTO,
    }
}

unsafe fn input<'a>(ptr: *const u8, len: usize) -> Result<&'a [u8], c_int> {
    if ptr.is_null() {
        if len == 0 {
            return Ok(&[]);
        }
        set_error("input pointer is null");
        return Err(ERR_NULL);
    }
    // SAFETY: the caller guarantees `ptr` is valid for `len` bytes for the
    // duration of the call (documented in include/jlc.h).
    Ok(unsafe { slice::from_raw_parts(ptr, len) })
}

unsafe fn cstr<'a>(ptr: *const c_char) -> Result<&'a str, c_int> {
    if ptr.is_null() {
        set_error("string pointer is null");
        return Err(ERR_NULL);
    }
    // SAFETY: NUL-terminated UTF-8 owned by the caller for the call duration.
    unsafe { CStr::from_ptr(ptr) }
        .to_str()
        .map_err(|error| {
            set_error(format!("argument is not valid UTF-8: {error}"));
            ERR_INVALID
        })
}

unsafe fn path_arg<'a>(ptr: *const c_char) -> Result<&'a Path, c_int> {
    Ok(Path::new(unsafe { cstr(ptr)? }))
}

unsafe fn out_bytes(out: *mut JlcBytes, data: Vec<u8>) -> c_int {
    if out.is_null() {
        set_error("output pointer is null");
        return ERR_NULL;
    }
    let boxed = data.into_boxed_slice();
    let len = boxed.len();
    let ptr = Box::into_raw(boxed) as *mut u8;
    // SAFETY: `out` is a caller-provided, writable `JlcBytes`.
    unsafe {
        *out = JlcBytes { ptr, len };
    }
    OK
}

unsafe fn out_u32(out: *mut u32, value: u32) -> c_int {
    if out.is_null() {
        set_error("output pointer is null");
        return ERR_NULL;
    }
    // SAFETY: caller-provided writable u32.
    unsafe {
        *out = value;
    }
    OK
}

unsafe fn progress(cb: JlcProgressCallback, done: u32, total: u32, phase: u32, user: *mut c_void) {
    if let Some(callback) = cb {
        // SAFETY: the callback is provided by the caller and only invoked with
        // the opaque `user` pointer it handed us.
        unsafe { callback(done, total, phase, user) };
    }
}

fn priority_scheme(priority: u8) -> Result<jlc_core::PriorityScheme, c_int> {
    match priority {
        0 => Ok(jlc_core::PriorityScheme::dialog_only()),
        1 => Ok(jlc_core::PriorityScheme::default_dialog_first()),
        2 => Ok(jlc_core::PriorityScheme::none()),
        other => {
            set_error(format!("unknown priority {other}; expected 0 (dialog), 1 (layered) or 2 (none)"));
            Err(ERR_INVALID)
        }
    }
}

fn manifest_json(input: &[u8]) -> jlc_core::Result<String> {
    let info = jlc_core::inspect(input)?;
    let ranges = jlc_core::block_ranges(input)?;
    let mut out = String::with_capacity(256 + info.blocks.len() * 160);
    out.push_str(&format!(
        "{{\"version\":{},\"records\":{},\"blocks\":{},\"uncompressed\":{},\"archive\":{},\"dictionary\":{},\"priorities\":[",
        info.version,
        info.total_records,
        info.total_blocks,
        info.total_uncompressed,
        info.compressed_bytes,
        info.dictionary_bytes
    ));
    for (index, (prio, label)) in info.priorities.iter().enumerate() {
        if index > 0 {
            out.push(',');
        }
        out.push_str(&format!("[{prio},\"{}\"]", json_escape(label)));
    }
    out.push_str("],\"blocks\":[");
    for (index, block) in info.blocks.iter().enumerate() {
        let offset = ranges.get(index).map(|(_, offset, _)| *offset).unwrap_or(0);
        if index > 0 {
            out.push(',');
        }
        out.push_str(&format!(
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
            offset
        ));
    }
    out.push_str("]}");
    Ok(out)
}

fn inspect_json(input: &[u8]) -> jlc_core::Result<String> {
    let info = jlc_core::inspect(input)?;
    Ok(format!(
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
    ))
}

fn scan_json(input: &[u8]) -> jlc_core::Result<String> {
    let scan = jlc_core::scan_truncated(input)?;
    let ids = |values: &[u32]| {
        values
            .iter()
            .map(|value| value.to_string())
            .collect::<Vec<_>>()
            .join(",")
    };
    Ok(format!(
        "{{\"totalBlocks\":{},\"totalRecords\":{},\"availableBlocks\":{},\"availableRecords\":{},\"availableBlockIds\":[{}],\"missingBlockIds\":[{}],\"tornBlock\":{},\"bytesPresent\":{},\"archiveBytes\":{}}}",
        scan.total_blocks,
        scan.total_records,
        scan.available_blocks,
        scan.available_records,
        ids(&scan.available_block_ids),
        ids(&scan.missing_block_ids),
        scan.torn_block.map(|id| id.to_string()).unwrap_or_else(|| "null".to_string()),
        scan.bytes_present,
        scan.archive_bytes
    ))
}

fn json_escape(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn block_bytes(input: &[u8], block_id: u32) -> Result<Vec<u8>, c_int> {
    let ranges = match jlc_core::block_ranges(input) {
        Ok(ranges) => ranges,
        Err(error) => return Err(core_code(&error)),
    };
    let count = ranges.len();
    let (_, offset, length) = match ranges.into_iter().find(|(id, _, _)| *id == block_id) {
        Some(range) => range,
        None => {
            set_error(format!("block {block_id} does not exist; archive has {count} blocks"));
            return Err(ERR_INVALID);
        }
    };
    let start = usize::try_from(offset).map_err(|_| {
        set_error("block offset does not fit usize");
        ERR_INVALID
    })?;
    let len = usize::try_from(length).map_err(|_| {
        set_error("block length does not fit usize");
        ERR_INVALID
    })?;
    let end = start.checked_add(len).ok_or_else(|| {
        set_error("block range overflows usize");
        ERR_INVALID
    })?;
    if end > input.len() {
        set_error(format!(
            "block {block_id} range {start}..{end} exceeds archive length {}",
            input.len()
        ));
        return Err(ERR_CORRUPT);
    }
    Ok(input[start..end].to_vec())
}

/* ------------------------------- JLC1 ---------------------------------- */

#[no_mangle]
pub extern "C" fn jlc_version(out: *mut JlcBytes) -> c_int {
    guard(|| {
        let text = format!(
            "{}+jlc{}+ncv{}",
            env!("CARGO_PKG_VERSION"),
            jlc_core::VERSION,
            ncv::VERSION
        );
        unsafe { out_bytes(out, text.into_bytes()) }
    })
}

#[no_mangle]
pub extern "C" fn jlc_last_error(out: *mut JlcBytes) -> c_int {
    // Deliberately bypasses `guard()`: that helper clears the thread-local
    // message first, and reading the message must not consume it.
    match catch_unwind(AssertUnwindSafe(|| unsafe { out_bytes(out, take_error().into_bytes()) })) {
        Ok(code) => code,
        Err(_) => ERR_PANIC,
    }
}

#[no_mangle]
pub extern "C" fn jlc_bytes_free(bytes: JlcBytes) {
    if bytes.ptr.is_null() || bytes.len == 0 {
        return;
    }
    // SAFETY: `bytes` came from `out_bytes` (a `Box<[u8]>` with exact len), and
    // the documented contract forbids the caller from changing ptr/len.
    unsafe {
        let slice_ptr = std::ptr::slice_from_raw_parts_mut(bytes.ptr, bytes.len);
        drop(Box::from_raw(slice_ptr));
    }
}

#[no_mangle]
pub extern "C" fn jlc_encode(
    input_ptr: *const u8,
    input_len: usize,
    priority: u8,
    out: *mut JlcBytes,
) -> c_int {
    jlc_encode_with_progress(input_ptr, input_len, priority, None, std::ptr::null_mut(), out)
}

#[no_mangle]
pub extern "C" fn jlc_encode_with_progress(
    input_ptr: *const u8,
    input_len: usize,
    priority: u8,
    cb: JlcProgressCallback,
    user_data: *mut c_void,
    out: *mut JlcBytes,
) -> c_int {
    guard(|| {
        let input = match unsafe { input(input_ptr, input_len) } {
            Ok(input) => input,
            Err(code) => return code,
        };
        let scheme = match priority_scheme(priority) {
            Ok(scheme) => scheme,
            Err(code) => return code,
        };
        unsafe { progress(cb, 0, 1, PHASE_ENCODE_START, user_data) };
        let options = jlc_core::EncodeOptions { priority: scheme, ..Default::default() };
        match jlc_core::encode(input, &options) {
            Ok(encoded) => {
                unsafe { progress(cb, 1, 1, PHASE_ENCODE_END, user_data) };
                unsafe { out_bytes(out, encoded.bytes) }
            }
            Err(error) => core_code(&error),
        }
    })
}

#[no_mangle]
pub extern "C" fn jlc_decode(input_ptr: *const u8, input_len: usize, out: *mut JlcBytes) -> c_int {
    guard(|| {
        let input = match unsafe { input(input_ptr, input_len) } {
            Ok(input) => input,
            Err(code) => return code,
        };
        match jlc_core::decode(input) {
            Ok(bytes) => unsafe { out_bytes(out, bytes) },
            Err(error) => core_code(&error),
        }
    })
}

#[no_mangle]
pub extern "C" fn jlc_decode_partial(
    input_ptr: *const u8,
    input_len: usize,
    max_prio: i32,
    out: *mut JlcBytes,
) -> c_int {
    guard(|| {
        let input = match unsafe { input(input_ptr, input_len) } {
            Ok(input) => input,
            Err(code) => return code,
        };
        let options = jlc_core::PartialOptions {
            max_prio: if max_prio < 0 { None } else { Some(max_prio as u8) },
            types: None,
            strict: false,
        };
        match jlc_core::decode_partial(input, &options) {
            Ok(partial) => unsafe { out_bytes(out, partial.bytes) },
            Err(error) => core_code(&error),
        }
    })
}

/// Two-stage decode used by the mobile "dialog first" UX: the dialog-only bytes
/// are produced first (progress phase 0), then the complete JSONL (phase 1).
#[no_mangle]
pub extern "C" fn jlc_decode_staged(
    input_ptr: *const u8,
    input_len: usize,
    out_dialog: *mut JlcBytes,
    out_full: *mut JlcBytes,
    cb: JlcProgressCallback,
    user_data: *mut c_void,
) -> c_int {
    guard(|| {
        let input = match unsafe { input(input_ptr, input_len) } {
            Ok(input) => input,
            Err(code) => return code,
        };
        let dialog = match jlc_core::decode_partial(
            input,
            &jlc_core::PartialOptions { max_prio: Some(0), types: None, strict: false },
        ) {
            Ok(partial) => partial.bytes,
            Err(error) => return core_code(&error),
        };
        if !out_dialog.is_null() {
            let code = unsafe { out_bytes(out_dialog, dialog) };
            if code != OK {
                return code;
            }
        }
        unsafe { progress(cb, 1, 2, PHASE_DIALOG, user_data) };
        let full = match jlc_core::decode(input) {
            Ok(bytes) => bytes,
            Err(error) => return core_code(&error),
        };
        unsafe { progress(cb, 2, 2, PHASE_FULL, user_data) };
        if out_full.is_null() {
            return OK;
        }
        unsafe { out_bytes(out_full, full) }
    })
}

#[no_mangle]
pub extern "C" fn jlc_manifest(input_ptr: *const u8, input_len: usize, out: *mut JlcBytes) -> c_int {
    guard(|| {
        let input = match unsafe { input(input_ptr, input_len) } {
            Ok(input) => input,
            Err(code) => return code,
        };
        match manifest_json(input) {
            Ok(json) => unsafe { out_bytes(out, json.into_bytes()) },
            Err(error) => core_code(&error),
        }
    })
}

#[no_mangle]
pub extern "C" fn jlc_inspect(input_ptr: *const u8, input_len: usize, out: *mut JlcBytes) -> c_int {
    guard(|| {
        let input = match unsafe { input(input_ptr, input_len) } {
            Ok(input) => input,
            Err(code) => return code,
        };
        match inspect_json(input) {
            Ok(json) => unsafe { out_bytes(out, json.into_bytes()) },
            Err(error) => core_code(&error),
        }
    })
}

#[no_mangle]
pub extern "C" fn jlc_block(
    input_ptr: *const u8,
    input_len: usize,
    block_id: u32,
    out: *mut JlcBytes,
) -> c_int {
    guard(|| {
        let input = match unsafe { input(input_ptr, input_len) } {
            Ok(input) => input,
            Err(code) => return code,
        };
        match block_bytes(input, block_id) {
            Ok(bytes) => unsafe { out_bytes(out, bytes) },
            Err(code) => code,
        }
    })
}

#[no_mangle]
pub extern "C" fn jlc_scan_truncated(
    input_ptr: *const u8,
    input_len: usize,
    out: *mut JlcBytes,
) -> c_int {
    guard(|| {
        let input = match unsafe { input(input_ptr, input_len) } {
            Ok(input) => input,
            Err(code) => return code,
        };
        match scan_json(input) {
            Ok(json) => unsafe { out_bytes(out, json.into_bytes()) },
            Err(error) => core_code(&error),
        }
    })
}

/// Real per-block transport progress in permille (0..=1000), taken from the
/// block header's packed progress code (`progressCode & 0x00FF_FFFF`).
#[no_mangle]
pub extern "C" fn jlc_block_progress_code(
    input_ptr: *const u8,
    input_len: usize,
    block_id: u32,
    out_permille: *mut u32,
) -> c_int {
    guard(|| {
        let input = match unsafe { input(input_ptr, input_len) } {
            Ok(input) => input,
            Err(code) => return code,
        };
        let info = match jlc_core::inspect(input) {
            Ok(info) => info,
            Err(error) => return core_code(&error),
        };
        let permille = match info.blocks.iter().find(|block| block.id == block_id) {
            Some(block) => block.progress_code & 0x00FF_FFFF,
            None => {
                set_error(format!("block {block_id} does not exist"));
                return ERR_INVALID;
            }
        };
        unsafe { out_u32(out_permille, permille) }
    })
}

/* ------------------------------- NCV2S --------------------------------- */

#[no_mangle]
pub extern "C" fn ncv_version(out: *mut JlcBytes) -> c_int {
    guard(|| {
        let text = format!("NCV2S/{}", ncv::VERSION);
        unsafe { out_bytes(out, text.into_bytes()) }
    })
}

#[no_mangle]
pub extern "C" fn ncv_derive(
    root_key_ptr: *const u8,
    root_key_len: usize,
    deposit_id: *const c_char,
    peer_id: *const c_char,
    archive_sha: *const c_char,
    gen: u32,
    out_key_b64u: *mut JlcBytes,
) -> c_int {
    guard(|| {
        let root = match unsafe { input(root_key_ptr, root_key_len) } {
            Ok(root) => root,
            Err(code) => return code,
        };
        let (deposit_id, peer_id, archive_sha) = unsafe {
            match (cstr(deposit_id), cstr(peer_id), cstr(archive_sha)) {
                (Ok(a), Ok(b), Ok(c)) => (a, b, c),
                (Err(code), _, _) | (_, Err(code), _) | (_, _, Err(code)) => return code,
            }
        };
        match ncv::derive_k(root, deposit_id, peer_id, archive_sha, gen) {
            Ok(key) => unsafe { out_bytes(out_key_b64u, ncv::base64_url_encode(&key).into_bytes()) },
            Err(error) => ncv_code(&error),
        }
    })
}

#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn ncv_store(
    path: *const c_char,
    archive_ptr: *const u8,
    archive_len: usize,
    projection_ptr: *const u8,
    projection_len: usize,
    deposit_id: *const c_char,
    archive_sha: *const c_char,
    object_id: *const c_char,
    k_gen_b64u: *const c_char,
    gen: u32,
    kind: *const c_char,
    variant: *const c_char,
    priority: *const c_char,
    out_header_json: *mut JlcBytes,
) -> c_int {
    guard(|| {
        let path = match unsafe { path_arg(path) } {
            Ok(path) => path,
            Err(code) => return code,
        };
        let archive = match unsafe { input(archive_ptr, archive_len) } {
            Ok(bytes) => bytes,
            Err(code) => return code,
        };
        let projection = match unsafe { input(projection_ptr, projection_len) } {
            Ok(bytes) => bytes,
            Err(code) => return code,
        };
        let (deposit_id, archive_sha, object_id, k_gen_b64u) = unsafe {
            match (cstr(deposit_id), cstr(archive_sha), cstr(object_id), cstr(k_gen_b64u)) {
                (Ok(a), Ok(b), Ok(c), Ok(d)) => (a, b, c, d),
                (Err(code), _, _, _) | (_, Err(code), _, _) | (_, _, Err(code), _) | (_, _, _, Err(code)) => {
                    return code;
                }
            }
        };
        let (kind, variant, priority) = unsafe {
            match (cstr(kind), cstr(variant), cstr(priority)) {
                (Ok(a), Ok(b), Ok(c)) => (a, b, c),
                (Err(code), _, _) | (_, Err(code), _) | (_, _, Err(code)) => return code,
            }
        };
        let k_gen = match ncv::base64_url_decode(k_gen_b64u) {
            Ok(key) => key,
            Err(error) => return ncv_code(&error),
        };
        let options = ncv::StoreOptions {
            archive,
            projection: if projection.is_empty() { None } else { Some(projection) },
            deposit_id_b64u: deposit_id,
            archive_sha_hex: archive_sha,
            object_id,
            k_gen: &k_gen,
            gen,
            kind,
            variant,
            priority,
        };
        match ncv::store_new(path, &options, None) {
            Ok(header) => match serde_json::to_vec(&header) {
                Ok(json) => unsafe { out_bytes(out_header_json, json) },
                Err(error) => {
                    set_error(format!("header json: {error}"));
                    ERR_INVALID
                }
            },
            Err(error) => ncv_code(&error),
        }
    })
}

#[no_mangle]
pub extern "C" fn ncv_read_header(path: *const c_char, out_header_json: *mut JlcBytes) -> c_int {
    guard(|| {
        let path = match unsafe { path_arg(path) } {
            Ok(path) => path,
            Err(code) => return code,
        };
        match ncv::read_header_file(path) {
            Ok(header) => match serde_json::to_vec(&header) {
                Ok(json) => unsafe { out_bytes(out_header_json, json) },
                Err(error) => {
                    set_error(format!("header json: {error}"));
                    ERR_INVALID
                }
            },
            Err(error) => ncv_code(&error),
        }
    })
}

#[no_mangle]
pub extern "C" fn ncv_open(
    path: *const c_char,
    k_gen_b64u: *const c_char,
    out_archive: *mut JlcBytes,
    out_projection: *mut JlcBytes,
) -> c_int {
    guard(|| {
        let path = match unsafe { path_arg(path) } {
            Ok(path) => path,
            Err(code) => return code,
        };
        let k_gen_b64u = match unsafe { cstr(k_gen_b64u) } {
            Ok(text) => text,
            Err(code) => return code,
        };
        let k_gen = match ncv::base64_url_decode(k_gen_b64u) {
            Ok(key) => key,
            Err(error) => return ncv_code(&error),
        };
        let opened = match ncv::open_file(path, &k_gen) {
            Ok((_, opened)) => opened,
            Err(error) => return ncv_code(&error),
        };
        let code = unsafe { out_bytes(out_archive, opened.archive) };
        if code != OK {
            return code;
        }
        if !out_projection.is_null() {
            if let Some(projection) = opened.projection {
                let code = unsafe { out_bytes(out_projection, projection) };
                if code != OK {
                    return code;
                }
            } else {
                unsafe {
                    *out_projection = JlcBytes { ptr: std::ptr::null_mut(), len: 0 };
                }
            }
        }
        OK
    })
}

#[no_mangle]
pub extern "C" fn ncv_rewrap(
    path: *const c_char,
    k_gen_b64u: *const c_char,
    k_next_b64u: *const c_char,
    next_gen: u32,
) -> c_int {
    guard(|| {
        let path = match unsafe { path_arg(path) } {
            Ok(path) => path,
            Err(code) => return code,
        };
        let k_gen_b64u = match unsafe { cstr(k_gen_b64u) } {
            Ok(text) => text,
            Err(code) => return code,
        };
        let k_next_b64u = match unsafe { cstr(k_next_b64u) } {
            Ok(text) => text,
            Err(code) => return code,
        };
        let k_gen = match ncv::base64_url_decode(k_gen_b64u) {
            Ok(key) => key,
            Err(error) => return ncv_code(&error),
        };
        let k_next = match ncv::base64_url_decode(k_next_b64u) {
            Ok(key) => key,
            Err(error) => return ncv_code(&error),
        };
        match ncv::rewrap_file(path, &k_gen, &k_next, next_gen) {
            Ok(_) => OK,
            Err(error) => ncv_code(&error),
        }
    })
}

#[no_mangle]
pub extern "C" fn ncv_delete(path: *const c_char) -> c_int {
    guard(|| {
        let path = match unsafe { path_arg(path) } {
            Ok(path) => path,
            Err(code) => return code,
        };
        match ncv::delete_file(path) {
            Ok(()) => OK,
            Err(error) => ncv_code(&error),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &[u8] = b"{\"type\":\"session\",\"version\":4,\"id\":\"s1\"}\n{\"seq\":1,\"type\":\"user\",\"text\":\"hi\"}\n{\"seq\":2,\"type\":\"assistant\",\"text\":\"hello\"}\n";

    #[test]
    fn cabi_encode_decode_roundtrip() {
        let mut encoded = JlcBytes { ptr: std::ptr::null_mut(), len: 0 };
        let code = jlc_encode(SAMPLE.as_ptr(), SAMPLE.len(), 0, &mut encoded);
        assert_eq!(code, OK);
        let archive = unsafe { slice::from_raw_parts(encoded.ptr, encoded.len).to_vec() };
        jlc_bytes_free(encoded);
        let mut decoded = JlcBytes { ptr: std::ptr::null_mut(), len: 0 };
        let code = jlc_decode(archive.as_ptr(), archive.len(), &mut decoded);
        assert_eq!(code, OK);
        let text = unsafe { slice::from_raw_parts(decoded.ptr, decoded.len) };
        assert_eq!(text, SAMPLE);
        jlc_bytes_free(decoded);
    }

    #[test]
    fn cabi_manifest_and_block() {
        let mut encoded = JlcBytes { ptr: std::ptr::null_mut(), len: 0 };
        assert_eq!(jlc_encode(SAMPLE.as_ptr(), SAMPLE.len(), 0, &mut encoded), OK);
        let archive = unsafe { slice::from_raw_parts(encoded.ptr, encoded.len).to_vec() };
        jlc_bytes_free(encoded);
        let mut manifest = JlcBytes { ptr: std::ptr::null_mut(), len: 0 };
        assert_eq!(jlc_manifest(archive.as_ptr(), archive.len(), &mut manifest), OK);
        let json = unsafe { slice::from_raw_parts(manifest.ptr, manifest.len) };
        let parsed: serde_json::Value = serde_json::from_slice(json).unwrap();
        assert_eq!(parsed["blocks"].as_array().unwrap().len(), 1);
        jlc_bytes_free(manifest);
        let mut block = JlcBytes { ptr: std::ptr::null_mut(), len: 0 };
        assert_eq!(jlc_block(archive.as_ptr(), archive.len(), 0, &mut block), OK);
        assert!(block.len >= jlc_core::BLOCK_HEADER_LEN);
        jlc_bytes_free(block);
    }

    #[test]
    fn cabi_errors_are_negative() {
        let mut out = JlcBytes { ptr: std::ptr::null_mut(), len: 0 };
        assert!(jlc_decode(std::ptr::null(), 3, &mut out) < 0);
        let junk = [0u8; 16];
        assert!(jlc_decode(junk.as_ptr(), junk.len(), &mut out) < 0);
        assert!(!out_of_internal(jlc_version).is_empty());
    }

    fn out_of_internal(entry: extern "C" fn(*mut JlcBytes) -> c_int) -> String {
        let mut bytes = JlcBytes { ptr: std::ptr::null_mut(), len: 0 };
        assert_eq!(entry(&mut bytes), OK);
        let text = if bytes.ptr.is_null() || bytes.len == 0 {
            Vec::new()
        } else {
            unsafe { slice::from_raw_parts(bytes.ptr, bytes.len) }.to_vec()
        };
        jlc_bytes_free(bytes);
        String::from_utf8(text).unwrap()
    }
}
