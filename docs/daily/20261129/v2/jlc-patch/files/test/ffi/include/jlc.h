/*
 * jlc-ffi — C ABI for the JLC1 JSONL container + NCV2S vault container.
 *
 * Memory ownership (read this before binding from Dart/Swift/Kotlin):
 *   - INPUT buffers (`const uint8_t*` + `size_t len`) are owned by the caller
 *     and are only read during the call. Rust never retains the pointer.
 *   - OUTPUT buffers are wrapped in `jlc_bytes`: Rust allocates them and the
 *     caller MUST return them with `jlc_bytes_free(out)` (same ptr/len). Freeing
 *     with `free()`/`delete` is undefined behaviour.
 *   - On error the output struct is left as {NULL, 0}; the caller may read the
 *     last error message with `jlc_last_error()` (thread-local).
 *   - `char*` path/string arguments are UTF-8 NUL-terminated, caller-owned.
 *
 * Thread safety: every function is re-entrant and keeps no mutable global
 * state. They are synchronous/blocking, so mobile callers should run heavy
 * encode/decode calls off the UI thread (Dart: Isolate.run; Kotlin: coroutine
 * Dispatchers.Default).
 *
 * Error codes (all functions): 0 = ok; -1 = null/ptr; -2 = io; -3 = corrupt;
 * -4 = truncated; -5 = unsupported; -6 = invalid argument; -7 = codec;
 * -8 = panic (caught); -9 = crypto/auth failure.
 */
#ifndef JLC_H
#define JLC_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  uint8_t* ptr;
  size_t len;
} jlc_bytes;

typedef void (*jlc_progress_cb)(uint32_t done, uint32_t total, uint32_t phase,
                                void* user_data);
/* phase: 0 = dialog layer decoded, 1 = full archive decoded */

int32_t jlc_version(jlc_bytes* out);              /* "0.1.0+njc1+ncv3" */
int32_t jlc_last_error(jlc_bytes* out);           /* UTF-8 message, may be empty */

/* priority: 0 = dialog (default), 1 = layered, 2 = none */
int32_t jlc_encode(const uint8_t* input, size_t input_len, uint8_t priority,
                   jlc_bytes* out);
int32_t jlc_encode_with_progress(const uint8_t* input, size_t input_len,
                                 uint8_t priority, jlc_progress_cb cb,
                                 void* user_data, jlc_bytes* out);
int32_t jlc_decode(const uint8_t* input, size_t input_len, jlc_bytes* out);
/* max_prio < 0 = all layers */
int32_t jlc_decode_partial(const uint8_t* input, size_t input_len,
                           int32_t max_prio, jlc_bytes* out);
/* Two-stage: dialog-only bytes first (progress 0), then full JSONL (1). */
int32_t jlc_decode_staged(const uint8_t* input, size_t input_len,
                          jlc_bytes* out_dialog, jlc_bytes* out_full,
                          jlc_progress_cb cb, void* user_data);
int32_t jlc_manifest(const uint8_t* input, size_t input_len, jlc_bytes* out);
int32_t jlc_inspect(const uint8_t* input, size_t input_len, jlc_bytes* out);
int32_t jlc_block(const uint8_t* input, size_t input_len, uint32_t block_id,
                  jlc_bytes* out);
int32_t jlc_scan_truncated(const uint8_t* input, size_t input_len,
                           jlc_bytes* out);
/* Real transport progress for one block: 0..=1000 permille. */
int32_t jlc_block_progress_code(const uint8_t* input, size_t input_len,
                                uint32_t block_id, uint32_t* out_permille);
void jlc_bytes_free(jlc_bytes bytes);

/* ---- NCV2S single-file vault container (viewer side A) ------------------ */
/* K_g = HKDF-SHA256(root_B, salt=utf8(depositId), info="dsh-mesh/vault/v2/K|peer|archiveSha|gen") */
int32_t ncv_version(jlc_bytes* out); /* "NCV2S/3" */
int32_t ncv_derive(const uint8_t* root_key, size_t root_key_len,
                   const char* deposit_id_b64u, const char* peer_id,
                   const char* archive_sha_hex, uint32_t gen,
                   jlc_bytes* out_key_b64u);
int32_t ncv_store(const char* path, const uint8_t* archive,
                  size_t archive_len, const uint8_t* projection,
                  size_t projection_len, const char* deposit_id_b64u,
                  const char* archive_sha_hex, const char* object_id,
                  const char* k_gen_b64u, uint32_t gen, const char* kind,
                  const char* variant, const char* priority,
                  jlc_bytes* out_header_json);
int32_t ncv_read_header(const char* path, jlc_bytes* out_header_json);
int32_t ncv_open(const char* path, const char* k_gen_b64u,
                 jlc_bytes* out_archive, jlc_bytes* out_projection);
int32_t ncv_rewrap(const char* path, const char* k_gen_b64u,
                   const char* k_next_b64u, uint32_t next_gen);
int32_t ncv_delete(const char* path);

#ifdef __cplusplus
}
#endif
#endif /* JLC_H */
