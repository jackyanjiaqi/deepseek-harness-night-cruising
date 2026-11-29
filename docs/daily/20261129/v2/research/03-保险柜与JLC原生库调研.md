# 03 · 保险柜与 JLC 原生库调研（v2）

> 状态：调研完成（2026-11-29，research-vault）
> 对应任务：`task-9`「v2 调研③：JLC 原生库移植 + 手机端远端保险柜 + dsh 远端工作区功能移植」
> 需求来源：`docs/daily/20261129/04-手机端建立lan+tailscale连接且自带jlc压缩.md` 第 4、6 条
> 事实口径：源码路径 + 行号（父仓库按精确路径读）；编译结论来自本机实测（`.toolchain`，Rust 1.100.1 + NDK 28.2）。
> 只读调研，未改任何源码。产物目录：`docs/daily/20261129/v2/research/`。

## 0. 结论速览

1. **JLC 可以直接在手机上跑，而且已验证能交叉编译**：`jlc` crate 只有 `zstd 0.13` + `crc32fast 1` 两个依赖，用本机 NDK 28.2 手工指定 `CC/AR/linker` 环境变量即可把「`jlc` + C ABI 薄封装」编成 Android `cdylib`，实测 **arm64-v8a `.so` = 1,283,376 B（strip 后 1,051,416 B）**、**x86_64 1,384,408 B**，`jlc_probe_encode/free` 符号正常导出，动态依赖只有 `libdl.so`/`libc.so`（zstd 静态链入）。**不需要** `@napi-rs` 或 Node。
2. **32 位 Android ABI 当前编不过**：`armv7-linux-androideabi` / `i686-linux-android` 因 `jsonl-native-compress/test/rust/src/archive.rs:129` 的 `16 * 1024 * 1024 * 1024`（`usize` 在 32 位上常量溢出）触发 `#[deny(arithmetic_overflow)]` 编译失败。修法两行（`cfg(target_pointer_width)` 分支或改用 `u64` + 截断），修完才能继续打 universal APK；否则 v2 只能出 `arm64-v8a + x86_64`。
3. **crate 本身禁止 unsafe**：`test/rust/src/lib.rs:1` 是 `#![forbid(unsafe_code)]`，因此 **C ABI 不能直接加进 `jlc` crate**，必须新建 `jlc-ffi`（或 `jlc-mobile`）wrapper crate 承载指针/所有权/`catch_unwind`。napi 绑定同理是独立 crate（`test/bindings/napi`）。
4. **手机端保险柜的正确角色是 A（观看方/保存方），不是 B**：需求写的是「存储**拉取的远端**会话加密数据」，即容器落在手机磁盘、开柜钥匙仍由 dsh（B）派生发放。当前 dsh 默认容器格式**不是** `.hdr+.dat`，而是**单文件 `NCV2S`**（`vault2.js:29,31,438-449`）；`.hdr/.dat` 只在 `vaultFormat:'split'` 调试模式。设计稿 §6 的二进制 `NCV2` 头已被 JSON 头取代（`vault2.js:437`）。
5. **容器加密格式可以 1:1 复刻**：`NCV2S` = 固定 2048 B 头区（`u32BE headerLen` + JSON 头）+ `NCV2D` 数据区（`"NCV2D"`+ver+archiveBox+projectionBox）；每个 box = `nonce(12)|tag(16)|cipher`；AAD 三个串固定（`hdr|depositId|gen|archiveSha`、`data|archive|depositId|archiveSha`、`data|projection|…|proj1`）。`K_g = HKDF-SHA256(B 的 root.key, salt=depositId 字符串, info="dsh-mesh/vault/v2/K|peer|archiveSha|gen")`（`vault2.js:544-546`）。
6. **目录层级 dsh 已经就是「设备-工作空间-会话」**：`<root>/<kind>/<workspaceRelative(cwd)>/<sha256(logical)[:40]>.ncv2`（`vault2.js:415-422`），`root` 默认 `<base>/.night-cruising/vault/<safeSegment(peer)[:24]>`（`vault2.js:115-117`），`workspaceRelative` 取会话 cwd 末 3 段清洗后拼路径（`vault2.js:124-128`）。手机端只需把 `<root>` 换成固定外部目录（`settings.roots[peerId].root`），无需改格式与路径算法。
7. **热开柜在手机上极便宜**：二次打开 = 读 2048 B 头 + `vault/open` → 解 `DEK` → 解 sidecar → `rewrap` 只重写 2048 B 头区（`vault2.js:480-506`，原地 `r+` + `fsync`）+ `vault/commit`，档案字节不重传。这与设计稿 §9 的 ≤2 KB / ≤2 RTT 预算一致。
8. **手机端必须实现 X25519 链路密钥才能拿到票据**：dsh 在 hello 里协商出 `linkKey` 后，`vault/open` 回包会 **删除明文 `key/nextKey`，只给 `keyBox/nextKeyBox`**（`mesh.js:659-666`）。手机若在 hello 里带 `xpk` 就必须自己派生 linkKey 开箱；不带 `xpk` 则 dsh 回退给明文票据（`mesh.js:659` 的 `entry.linkKey` 为空）。两条路都可走，建议 P2 直接做 X25519 以求协议等价（算法在 `link-crypto.js:17-41`，已抄录于 §C.3）。
9. **napi 绑定对手机端不需要**：`test/bindings/napi` 是给 Node 宿主进程用的 spike，`crate-type=["cdylib"]` + napi3；手机端 Tauri 直接 `rlib` 依赖，Flutter 用 C ABI `cdylib`。保留它只为 dsh 桌面侧不变。
10. **远端工作区功能可以完整映射到现有 RPC**：面板功能≈ `sessions/list`、`sessions/index`、`sessions/events`、`workspaces/list`、`files/list|stat|read`、`sessions/export/prepare|block|cancel` + `mesh-bin`、`vault/open|commit`、`vault/status`。手机端 v2 无新增 RPC 即可跑通主路径；唯一建议新增的是 **`sessions/export/ack` 断点续传**（`docs/daily/20261126/02-P3块传输集成设计.md` §3 已设计、`transfer.js` 未实现），对手机弱网很值。
11. **最大风险不是 JLC 而是内存与后台**：JLC 解码是「整档案 → 整 JSONL」一次性分配（`decode(bytes)->Vec<u8>`），20 MB 档案解码后常 100 MB+；Android 低内存设备 + 后台 Doze + 长时间块拉取需要前台服务/WorkManager，属于 P1 必解，不是可选优化。
12. **与 lead 计划 D6 的措辞需要修正**：`00-第二版开发计划.md` D6 写「手机端实现 B 侧」，但同一份计划 D6 又要求容器落手机固定目录——**B 侧是发钥匙方（root.key + ledger 在 dsh），容器在 A 侧**。按 04 文档第 6 条，手机端 v1 只需实现 **A 侧**（存/开/换钥/删/目录/用量/清空），B 侧整套（审批、撤销、审计、根密钥、目录 pending 倒计时）不移植。详见 §C.6。

---

## A. JLC1 格式与 Rust API 摘要

### A.1 容器格式（字节级）

来源：`jsonl-native-compress/test/rust/src/archive.rs:29-37`、`docs/daily/20261124/02-Rust模块设计.md`。

| 常量 | 值 | 位置 |
| --- | --- | --- |
| `MAGIC` | `"JLC1"`（4 B） | `archive.rs:29` |
| `BLOCK_MAGIC` | `"BLK1"`（4 B，块头内） | `archive.rs:31` |
| `VERSION` | `1` | `archive.rs:33` |
| `CODEC_ZSTD` | `0`（唯一编码器：zstd） | `archive.rs:35` |
| `BLOCK_HEADER_LEN` | `60` B 固定块头 | `archive.rs:37` |
| `INDEX_ENTRY_LEN` | `64` B 固定索引项 | `archive.rs:39` |
| `HEADER_PREFIX_LEN` | `36` B（私有：magic/len/flags/totals 前缀，随后是字典与索引） | `archive.rs:41` |
| flags | `0x0001` 带字典、`0x0002` 源为 `.jsonl.zstd` | `archive.rs:43-44` |

- 块 = `60 B 块头（含块魔法/prio/first_record/records/uncompressed/compressed/first_seq/last_seq/progressCode/CRC32）+ zstd 负载`；块级自包含，块间无共享解码状态，缺块只丢该块。
- 块按 `(priority, first_record)` 物理重排；逻辑序由块内 varint 增量记录下标恢复，所以「对话优先」不改变输出字节序。
- 头区之后是索引项（每块 64 B），第一个块数据 offset 即头长 —— **manifest 的 `offset` 就是块（头+负载）在 archive 内的绝对起点**（`bindings/napi/src/lib.rs:107-125`）。
- 压缩率（真实 4 份 DSH 会话，`docs/daily/20261124/00-索引与结论.md`「关键数字速览」）：原始体积的 **7.51%–12.67%**（archive 档）/ **8.27%–13.19%**（transfer 档），与整文件 `zstd -9` 的 6.60%–12.17% 同量级。

### A.2 Rust 公共 API（签名，`test/rust/src/lib.rs:24-32` 重导出）

```rust
pub const MAGIC: [u8;4]; pub const BLOCK_MAGIC: [u8;4]; pub const VERSION: u8;
pub const CODEC_ZSTD: u8; pub const BLOCK_HEADER_LEN: usize; pub const INDEX_ENTRY_LEN: usize;

pub fn encode(input: &[u8], options: &EncodeOptions) -> Result<EncodedArchive>;
pub fn decode(bytes: &[u8]) -> Result<Vec<u8>>;
pub fn decode_with_limits(bytes: &[u8], limits: &DecodeLimits) -> Result<Vec<u8>>;
pub fn decode_partial(bytes: &[u8], options: &PartialOptions) -> Result<PartialOutput>;
pub fn decode_partial_with_limits(bytes: &[u8], options: &PartialOptions, limits: &DecodeLimits) -> Result<PartialOutput>;
pub fn inspect(bytes: &[u8]) -> Result<ArchiveInfo>;
pub fn inspect_with_limits(bytes: &[u8], limits: &DecodeLimits) -> Result<ArchiveInfo>;
pub fn scan_truncated(bytes: &[u8]) -> Result<ScanReport>;                     // 断点续传/截断扫描
pub fn scan_truncated_with_limits(bytes: &[u8], limits: &DecodeLimits) -> Result<ScanReport>;
pub fn block_ranges(bytes: &[u8]) -> Result<Vec<(u32 /*id*/, u64 /*offset*/, u64 /*len*/)>>; // 随机访问
pub fn scan_zstd_frames(input: &[u8]) -> Result<FrameScan>;                    // source.rs
pub fn unwrap_session_log(input: &[u8]) -> Result<(SourceKind, Vec<u8>)>;      // source.rs
pub struct PriorityScheme; // dialog_only() / default_dialog_first() / none()
```

关键结构（`archive.rs`）：

```rust
pub struct EncodeOptions {              // 默认: 512 条/块, 1 MiB/块, zstd -9, 无字典, dialog_only
    pub block_records: usize, pub block_bytes: usize, pub zstd_level: i32,
    pub zstd_dict_bytes: usize, pub priority: PriorityScheme, pub allow_torn_source: bool,
}
pub struct EncodedArchive { pub bytes: Vec<u8>, pub stats: EncodeStats }
pub struct DecodeLimits {               // 格式安全边界，不是模型文本上限
    pub max_block_bytes: usize,         // 默认 256 MiB
    pub max_total_bytes: usize,         // 默认 16 GiB  ← 32 位溢出点
    pub max_blocks: u32,                // 默认 1_000_000
}
pub struct PartialOptions { pub max_prio: Option<u8>, pub types: Option<Vec<String>>, pub strict: bool }
pub struct ArchiveInfo {                // inspect(): 版本/编码/flags/来源/总记录/总块/总字节/头长/字典/
    ...                                  // priorities:Vec<(u8,String)>, event_types, blocks:Vec<BlockInfo>
}
pub struct BlockInfo {                  // id, prio, first_record, records, uncompressed_bytes,
    ...                                  // compressed_bytes, first_seq, last_seq, progress_code
}
pub struct ScanReport {                 // total_blocks/records, available_blocks/records,
    ...                                  // available_block_ids, missing_block_ids, torn_block, bytes_present, archive_bytes
}
pub struct PartialOutput { pub bytes: Vec<u8>, pub report: PartialReport }     // complete: bool
pub enum Error { Io, Corrupt, Truncated, Unsupported, InvalidArgument, Codec }  // error.rs
```

设计约束（对手机端重要）：crate 明确「不设请求/传输/解码截止时间」，取消由调用方负责（`lib.rs:15-17` 文档注释）；`#![forbid(unsafe_code)]`（`lib.rs:1`）。

### A.3 crate 依赖与体积（实测 + 清单）

`jsonl-native-compress/test/rust/Cargo.toml`：

```toml
[package] name = "jlc" version = "0.1.0" edition = "2021" rust-version = "1.75" license = "MIT"
[dependencies] zstd = "0.13"   crc32fast = "1"
[profile.release] opt-level = 3, lto = "thin", codegen-units = 1
```

| 产物 | 平台 | 体积（实测） | 来源 |
| --- | --- | --- | --- |
| `jlc` CLI（release） | macOS arm64 | 1,263,088 B | `test/rust/target/release/jlc`（2026-11-26 产物） |
| `jlc.node`（napi3） | macOS arm64 | 1,375,056 B | `test/bindings/napi/jlc.node` |
| `libjlc_mobile_probe.so`（含 C ABI） | **Android arm64-v8a** | **1,283,376 B**；strip 后 1,051,416 B | 本次实测 `/tmp/jlc-probe-target/aarch64-linux-android/release/` |
| 同上 | Android x86_64 | 1,384,408 B | 本次实测 |
| `libjlc_mobile_probe.a`（staticlib） | Android arm64 | 26,368,976 B（未 strip，含 zstd C 对象） | 本次实测 |

- `.so` 动态依赖只有 `libdl.so`、`libc.so`；**zstd 与 crc32fast 是静态链入**，无 `libzstd.so` 运行期依赖 → 随包分发无兼容问题。
- 4 ABI 全打满增量 ≈ 1.2+1.0+1.4+0.9 MB ≈ **4–5 MB**（APK 压缩后更小）。相对 v1 APK 可接受。
- 构建网格：`zstd` crate 通过 `cc` 编译 C 源码，必须给 NDK clang；`lto="thin"` 在跨语言静态库上工作正常。

### A.4 napi 绑定现状（`test/bindings/napi/`）

- `Cargo.toml`：`crate-type=["cdylib"]`，`jlc = { path = "../../rust" }`，`napi 3 (napi8)` + `napi-derive 3`；**没有** `@napi-rs/cli` 平台包/`optionalDependencies`（README「未做（生产化清单）」明确）。
- 已导出（`bindings/napi/src/lib.rs`）：`encode(input, priority?)`、`encodeAsync`、`decode`、`decodeAsync`、`decodePartial(input, max_prio?)`、`inspect(input)→JSON string`、`manifest(input)→JSON string`、`block(input, id)→Buffer`。
- `manifest` JSON 字段（dsh 侧 `transfer.prepare` 直接 `JSON.parse`）：`version,records,blocks,uncompressed,archive,dictionary,priorities:[[prio,"label"]],blocks:[{id,prio,firstRecord,records,uncompressed,compressed,firstSeq,lastSeq,progressCode,offset}]`。
- 结论：**手机端完全不需要 napi**。napi 只服务于 dsh 桌面 Host 进程（Node）。手机端 Flutter 用 C ABI `cdylib`（§B.2），Tauri 用 Rust `rlib`（§B.1）。

### A.5 与 dsh 传输层的衔接（手机端要实现的对端协议）

来源：`plugins/account-mesh/src/transfer.js`、`docs/daily/20261126/02-P3块传输集成设计.md`。

| 控制面 op | 入参 | 返回 |
| --- | --- | --- |
| `sessions/export/prepare` | `{sessionId, priority}` | `{transferId, manifest, headerBase64, headerBytes, archiveBytes, vault?}`（`transfer.js:171-217`） |
| `sessions/export/block` | `{transferId, blockId}` | `{ok, blockId, bytes, parts}`；随后 `mesh-bin` 推送 |
| `sessions/export/cancel` | `{transferId}` | `{ok}` |
| `sessions/export/ack` | `{transferId, receivedBlocks}` | **设计有、实现无**（`transfer.js` 只有 prepare/block/cancel）→ 手机弱网续传需要补 |

数据面帧（`transfer.js:20-51`）：

```text
"JLCB"(4) | version u8=1 | headerLen u16BE | header JSON UTF-8 | block payload
header = {"transferId":"<uuid>","blockId":<u32>,"part":<n>,"parts":<m>}
MAX_BINARY_FRAME = 240 KiB；MAX_BINARY_PAYLOAD = 200 KiB；单块 60 B + compressed，超 200 KiB 切片
```

- `vault` 字段：**当前实现无条件返回**（只要 B 起了 `hostedVault`，`transfer.js:179-196`）；设计稿 §7.1 的 `caps:["vault2"]` 门控**尚未实现**——用 `grep -n "caps" plugins/account-mesh/src/*.js` 在 `src/` 下**零命中**，hello 也没有 `caps` 字段。`vaultRelease` 只在 `vault/open` 生效（`vault2.js:601-603`），所以 B 设 `deny` 时首次拉取仍会发 `K_0`、手机能落容器，但二次开柜被拒（可接受，回退分页）。
- `vault.sessionCwd` 即会话 cwd，用于 workspace 分层（`transfer.js:182-193`、`prepare` 返回体 `transfer.js:213-219`）。
- hello/hello-ack 实际字段（`mesh.js:363-386`、`mesh.js:587-589`）：`{nonce, dev, name, v, pk, sig, xpk, xsig}`；`xpk/xsig` **无条件携带**（不是 caps 协商），旧对端忽略。手机端要宣告 `deviceType/平台/能力` 需要 dsh 侧新增字段（见 §E.1）。
- 发送端语义要点：`prepare` 会阻塞到整份 archive 编码完成并入内存（`encodeAsync`），`MAX_SENDS=4`；`block` 校验 `transferId` 归属 peer。

---

## B. 移动端移植路径

### B.1 Tauri / Rust：直接依赖 crate（最省事）

**推荐形态**：`apps/tauri/src-tauri` 的 Rust 侧新增依赖，UI 通过 `invoke` 命令调用。

1. 依赖方式三选一（按优先级）：
   - **vendored 拷贝**：把 `jsonl-native-compress/test/rust` 复制为 `apps/tauri/vendor/jlc/`（或 `apps/shared/jlc/`，Flutter 共用），Cargo.toml 写 `jlc = { path = "../vendor/jlc" }`。**推荐**：跨仓库构建可复现，不受父目录布局影响。
   - `path = "../../../jsonl-native-compress/test/rust"` 相对打穿父仓库：能编，但父目录变化即断，且 CI 需要两个仓库同布局。
   - crates.io 发布：JLC 还没发包（`version = 0.1.0`、无 `publish` 元数据），v2 不做。
2. **lib 形态**：Tauri 主 crate 现有 `crate-type = ["staticlib","cdylib","rlib"]`，作为 rlib 依赖 `jlc` 即可，**不需要额外 cdylib**；JLC + NCV2 容器 + 加密全部在 Rust 侧，WebView 只拿 JSON 投影。
3. Android 交叉编译：Tauri v2 走 `cargo-tauri android` / gradle，目标 `aarch64-linux-android`（默认）与 `armv7-linux-androideabi`（universal APK 需要）。**注意 §B.4 的 32 位溢出问题**，不修则 Tauri universal 构建会失败或需 `--target aarch64` 单独出包。
4. 需要 Rust 侧补的 crate（推荐版本，均为纯 Rust/可在 Android 编译）：`aes-gcm 0.10`、`hkdf 0.12`、`sha2 0.10`、`base64 0.22`、`serde/serde_json 1`、`ed25519-dalek 2`（验 `vault/open` 票据签名）；网络侧另见调研①②。
5. 风险：Tauri 2 + `rust-version = "1.92"` 已声明，本机 1.100.1 满足；`zstd` C 编译在 gradle/tauri 构建里同样需要 NDK 环境变量（Tauri 的 android 构建会自动设 `CC_*`，实测手工环境也可）。

### B.2 Flutter / Dart：Rust `cdylib` + `dart:ffi`

**总体**：新增独立 crate `jlc-ffi`（**不**改 `jlc`，因其 `forbid(unsafe_code)`），`crate-type = ["cdylib","staticlib"]`，`cargo build` 出 4 ABI `.so` 放进 `apps/flutter/android/app/src/main/jniLibs/<abi>/`，Dart 用 `dart:ffi` 调 C ABI。

crate 布局建议（新增在 `jsonl-native-compress/test/ffi/`，或 `apps/shared/jlc-ffi/` 若允许跨工程 vendored）：

```
jlc-ffi/
  Cargo.toml        # [lib] crate-type = ["cdylib","staticlib"]; deps: jlc={path="../rust"}, serde_json
  src/lib.rs        # C ABI（下）
  src/ncv.rs        # NCV2S 容器读写 + AES-256-GCM/HKDF/SHA-256（§C.2）
  include/jlc.h     # 可选，给 ffigen 用
```

#### B.2.1 C ABI 设计（精确签名 + 内存所有权）

```c
// ---- JLC 编解码 ----
typedef struct { uint8_t* ptr; size_t len; } jlc_bytes;   // 由 Rust 分配，调用方用 jlc_bytes_free 释放

// priority: 0=dialog, 1=layered, 2=none
int32_t jlc_encode(const uint8_t* input, size_t input_len, uint8_t priority, jlc_bytes* out);
int32_t jlc_decode(const uint8_t* input, size_t input_len, jlc_bytes* out);
// max_prio < 0 表示 None（全部层）
int32_t jlc_decode_partial(const uint8_t* input, size_t input_len, int32_t max_prio, jlc_bytes* out);
int32_t jlc_manifest_json(const uint8_t* input, size_t input_len, jlc_bytes* out);  // UTF-8 JSON
int32_t jlc_inspect_json(const uint8_t* input, size_t input_len, jlc_bytes* out);
int32_t jlc_block(const uint8_t* input, size_t input_len, uint32_t block_id, jlc_bytes* out);
int32_t jlc_scan_truncated_json(const uint8_t* input, size_t input_len, jlc_bytes* out);
void    jlc_bytes_free(jlc_bytes bytes);   // 必须传回同一 ptr/len；不可用 free()
int32_t jlc_last_error_code(void);         // 线程局部；可选
const char* jlc_version(void);             // 静态字符串，给 Dart 校验绑定/库版本一致
```

- 返回码：`0` 成功；`-1` 空指针/非法参数；`-2` io；`-3` corrupt；`-4` truncated；`-5` unsupported；`-6` invalid argument；`-7` codec；`-8` panic（`catch_unwind` 兜底）。错误信息不进 C 字符串，需要时由 `jlc_last_error_code` + 上层映射；也可加 `jlc_last_error_message(char* buf, size_t cap)`。
- **内存所有权规则（必须写进 Dart 绑定注释）**：输入 buffer 由 Dart 拥有，只在调用期间有效，Rust 不保留指针；输出 buffer 由 Rust `Vec<u8>` `into_raw` 分配，**必须**由 `jlc_bytes_free` 用同一 `len` 释放；禁止 Dart 用 `malloc/free` 交叉释放；每次失败时 `out` 不写（或写 `{null,0}`）。
- **panic 安全**：每个 `extern "C"` 函数体内 `std::panic::catch_unwind(AssertUnwindSafe(..))`；`Cargo.toml` **不要** `panic="abort"`（abort 会直接杀进程，无法转错误码）。
- **线程/阻塞**：所有函数同步阻塞；Flutter 侧放进 `Isolate.run()`（或自建后台 isolate）调用，避免主 isolate 掉帧；FFI 函数本身可重入、无全局可变状态（`jlc_last_error` 用 `thread_local!`）。
- 大 buffer 传递用 `Pointer<Uint8>.fromAddress`/`allocate`；避免每次跨 isolate 复制两次，可在 isolate 内完成「读块→拼装→解码」。

#### B.2.2 NCV2S 容器 C ABI（手机是 A 侧，见 §C.2）

```c
// 首次托管：把 archive + 可选 projection JSON 写成 .ncv2（内部生成随机 DEK，K_0 wrap）
int32_t ncv_store(const char* path, const uint8_t* archive, size_t archive_len,
                  const uint8_t* projection_json, size_t projection_len,   // 可为 NULL/0
                  const char* deposit_id_b64u, const char* archive_sha_hex,
                  const char* k0_b64u, uint32_t gen,
                  const char* kind, const char* variant,
                  char* out_header_json, size_t out_cap);
// 只读头（给上层决定是否开柜）
int32_t ncv_read_header(const char* path, char* out_header_json, size_t out_cap);
// 开柜：用 K_g 解出 DEK → 解 archive / projection
int32_t ncv_open(const char* path, const char* kg_b64u, jlc_bytes* out_archive, jlc_bytes* out_projection);
// 换钥：只重写 2048 B 头区
int32_t ncv_rewrap(const char* path, const char* kg_b64u, const char* kg_next_b64u, uint32_t next_gen);
int32_t ncv_delete(const char* path);
```

> 也可以把容器逻辑留在 Dart/JS（AES-GCM 有现成包），但**不推荐**：Rust 侧已有 archive 字节、丢给 Dart 再加密要跨 isolate 复制整份数据；且 `cryptography`(Dart) 的 AES-GCM 是纯 Dart，慢一个量级。放 Rust 里一次完成「块拼装 → 校验 sha → 加密落盘」。

#### B.2.3 构建脚本（4 ABI，实测可用，不依赖 cargo-ndk）

`apps/flutter/tool/build_jlc_android.sh`（示意，已验证同命令在 /tmp 成功）：

```bash
#!/usr/bin/env bash
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/.toolchain/env.sh"
NDK_BIN="$NDK_HOME/toolchains/llvm/prebuilt/darwin-x86_64/bin"
CRATE="$NC_APPS_ROOT/../jsonl-native-compress/test/ffi"      # 或 vendored 路径
OUT="$NC_APPS_ROOT/apps/flutter/android/app/src/main/jniLibs"
PROFILE="${PROFILE:-release}"

# rust target : NDK clang 前缀 : jniLibs ABI
MATRIX=(
  "aarch64-linux-android:aarch64-linux-android24:arm64-v8a"
  "armv7-linux-androideabi:armv7a-linux-androideabi24:armeabi-v7a"
  "x86_64-linux-android:x86_64-linux-android24:x86_64"
  "i686-linux-android:i686-linux-android24:x86"
)
for row in "${MATRIX[@]}"; do
  IFS=: read -r triple clang abi <<<"$row"
  export "CC_${triple//-/_}=$NDK_BIN/${clang}-clang"
  export "CXX_${triple//-/_}=$NDK_BIN/${clang}-clang++"
  export "AR_${triple//-/_}=$NDK_BIN/llvm-ar"
  export "CARGO_TARGET_$(echo "$triple" | tr 'a-z-' 'A-Z_')_LINKER=$NDK_BIN/${clang}-clang"
  cargo build --manifest-path "$CRATE/Cargo.toml" --target "$triple" --"$PROFILE"
  mkdir -p "$OUT/$abi"
  cp "$CRATE/target/$triple/$PROFILE/libjlc_ffi.so" "$OUT/$abi/"
  "$NDK_BIN/llvm-strip" "$OUT/$abi/libjlc_ffi.so"
done
```

- 已在 `/tmp` 实测：aarch64 + x86_64 成功；**armv7/i686 目前失败**（§B.4），需先修 `archive.rs:129`。
- 若想用 `cargo-ndk`：`cargo install cargo-ndk`（本机未装），命令 `cargo ndk -t arm64-v8a -t armeabi-v7a -t x86_64 -t x86 -o jniLibs build --release`，本质与上表等价；**结论：不必装 cargo-ndk**，手写 env 已在 CI 内可控。
- Gradle 侧：`jniLibs` 默认目录 `android/app/src/main/jniLibs` 会被打包；建议 `android { packagingOptions { jniLibs { useLegacyPackaging = false } } }`（默认即可），并在 `abiFilters` 里限制支持的 ABI。

#### B.2.4 Dart 绑定方案

- **ffigen**（推荐手写 **不** 上 ffigen，理由：API 只有 ~15 个函数 + 一个 struct，手写 30 行更可控、不用引 `ffi_tool`/`clang` 链）：`DynamicLibrary.open('libjlc_ffi.so')`，`lookupFunction` 逐个绑定；`final class JlcBytes extends Struct { external Pointer<Uint8> ptr; @Size() external int len; }`。
- 若坚持 ffigen：提供 `include/jlc.h`，`ffigen.yaml` 指定 `headers` + `functions.include` 白名单，生成 `lib/generated/jlc_bindings.dart`（v1 已有 `lib/generated/` 目录先例）。
- 版本护栏：`jlc_version()` 与 Dart 侧常量比对，不一致直接拒绝（防 ABI/格式漂移）。
- 组装/解码放 isolate：`await Isolate.run(() => _decodeInIsolate(bytes))`；注意 isolate 内重新 `DynamicLibrary.open`（顶层 `static final` 不跨 isolate）。

### B.3 是否需要 napi？——不需要

| 端 | 宿主 | 需要的形态 | 理由 |
| --- | --- | --- | --- |
| dsh 桌面 | Node（Cordis 插件） | napi `.node` | 现状，保持不变 |
| Tauri | Rust 主进程 | `rlib` 依赖 | 同语言，零 FFI |
| Flutter | Dart VM | C ABI `cdylib` | `dart:ffi` 直连 |

napi 用在手机上只有坏处（Node 运行时体积、JSI 生命周期、Android 上无法直接加载 `.node`）。

### B.4 本机交叉编译实测记录（证据）

| 项 | 值 |
| --- | --- |
| 环境 | `.toolchain`：cargo/rustc 1.100.1、NDK 28.2.13676358、`aarch64-linux-android` 等 4 target 已装 |
| 探测 crate | `/tmp/jlc-mobile-probe`：`crate-type=["cdylib","staticlib"]`，`jlc={path=.../test/rust}`，导出 `jlc_probe_encode/jlc_probe_free/jlc_probe_noop` |
| arm64-v8a | ✅ `Finished release in 2.39s`；`libjlc_mobile_probe.so` 1,283,376 B；`llvm-nm -D` 三个符号均 `T`；`llvm-readelf -d` NEEDED 仅 `libdl.so`/`libc.so`；`llvm-strip` 后 1,051,416 B |
| x86_64 | ✅ 1,384,408 B |
| armeabi-v7a | ❌ `error: this arithmetic operation will overflow`，定位 `test/rust/src/archive.rs:129:30`（`DecodeLimits::default` 的 `16 * 1024 * 1024 * 1024` 在 32 位 `usize` 上常量溢出，`#[deny(arithmetic_overflow)]` 生效） |
| x86 (i686) | ❌ 同上 |
| 设备加载 | **待验证**：无 Android 设备/模拟器参与本轮，仅验证到「编译 + 符号 + 依赖」；`dlopen` + 一次 encode/decode 的 golden vector 测试留给 P1 |

32 位修复建议（跨工程改动项，§E.2）：

```rust
// archive.rs:125-133
impl Default for DecodeLimits {
    fn default() -> Self {
        #[cfg(target_pointer_width = "64")]
        const MAX_TOTAL: usize = 16 * 1024 * 1024 * 1024;
        #[cfg(not(target_pointer_width = "64"))]
        const MAX_TOTAL: usize = usize::MAX / 2;   // 32 位设备上 16 GiB 本无意义
        Self { max_block_bytes: 256 * 1024 * 1024, max_total_bytes: MAX_TOTAL, max_blocks: 1_000_000 }
    }
}
```

> 注意 `max_block_bytes: 256 MiB` 在 32 位也接近 `usize` 上限（4 GiB），但它是字面量 268,435,456 < 2^31，不会溢出；只有 16 GiB 那一行溢出。

---

## C. 手机端远端保险柜设计

### C.0 角色澄清（重要，纠正计划 D6 的表述）

| 角色 | 谁 | 磁盘上有什么 | 手机是否需要 |
| --- | --- | --- | --- |
| **A 观看方** | 手机（v2） | `.ncv2` 容器（archive 密文 + 投影 sidecar 密文）+ `index.json`（只有哈希键） | **需要**，这就是 04 文档第 6 条要的「拉取的远端会话加密数据」 |
| B 托管方 | dsh（远端） | `root.key`（32 B）+ `ledger.json` + `host-settings.json` | 不需要（手机没有会话可托管给 dsh） |

04 原文「手机端只有 **远端放在手机端的** 远端保险柜 设置」= dsh 底栏两个 scope 中「远端在本机」那一个（A 侧）。dsh 侧另一个 scope「本机作为远端」（B 侧：给别人发钥匙）在手机上无意义，不移植。因此 v2 手机端保险柜**只做 A 侧**：目录、用量、清空、容器列表；开柜仍要 dsh 在线放行（B 不在线就开不了，属于设计取舍，见 §F.3）。

### C.1 固定目录布局（设备-工作空间-会话）

dsh 现有算法（可直接复用，无需重新设计）：

```text
root           = settings.roots[peerId].root          // 每台设备一个根，用户可选；默认 <vaultRoot>/.night-cruising/vault/<safeSegment(peerId)[:24]>
workspaceDir   = <root>/<kind>/<workspaceRelative(sessionCwd)>
container      = <workspaceDir>/<sha256(peerId\0kind\0objectId\0variant)[:40]>.ncv2
```

- `workspaceRelative(cwd)`：`cwd` 按 `/`、`\` 拆分 → 去掉空/`.`/`..` → 每段 `safeSegment`（非 `[A-Za-z0-9._-]` 换 `_`）→ **取末 3 段** 拼回路径（`vault2.js:124-128`）。例：`/Users/x/proj/night-cruising-apps` → `proj/night-cruising-apps`（2 段）；`/a/b/c/d` → `b/c/d`。
- `kind`：当前唯一 `session`；未来 `radio`/`game` 共用（设计稿件 §17）。
- 文件名字段：`logical = peerId \0 kind \0 objectId \0 variant`，`sha256(logical).hex[:40]`（`vault2.js:418-419`）。**磁盘上看不到会话标题**（隐私 T1），但目录名有设备与工作区路径可读。

手机端建议值（同时满足「固定地址 + 文件管理器可见」）：

```text
/storage/emulated/0/Documents/NightCruising/vault/
  <peerDeviceId 取前 24 个安全字符>/            # 设备级
    session/                                     # kind
      <workspace 末 3 段>/                        # 工作空间级
        <sha40>.ncv2                              # 会话级（一个文件 = 一个会话）
  index.json        # A 侧索引（哈希键 → depositId/gen/bytes/lastUsedAt），0600 语义靠应用私有区
  .nomedia          # 防止媒体库扫描/相册出现
```

- 手机端 `settings.roots[peerId].root` 直接设为上面设备目录（`vault2.js:285-303` 的 `setRoot` 语义：容器为空才允许换目录）。
- 三级「设备/工作空间/会话」由此得到：目录两层 + 文件一层；文件管理器里能直接看到每个会话容器的**大小与修改日期**，打开是二进制乱码/无法解析 → 满足需求。
- **不要**把会话标题/中文名写进路径或索引：与 dsh 的 T1（拿到磁盘也看不到标题）保持一致；想「人可读」只能牺牲隐私，二选一由产品拍板（建议保持哈希）。

### C.2 加密容器格式：复用 NCV2S（单文件），不要自造

> 事实修正：设计稿 `托管保险柜与本地缓存.md` §6.1 写的是 `.hdr`（二进制 120 B）+ `.dat`；**rc.15-rc.18 实现已改为默认单文件 `NCV2S`**（`vault2.js:29,31,136,438-449`；设计稿 §18.2 也承认「默认已是单文件 NCV2S，`vaultFormat: split` 保留兼容/调试」）。手机端按 **NCV2S** 实现；`split` 模式不必移植。

单文件 `NCV2S` 精确布局（`vault2.js:438-449, 519-533`）：

```text
offset  size   field
0       4      headerLen（u32 BE）           // JSON 头长度
4       var    header JSON（UTF-8）          // {magic:"NCV2", version:3, gen, kind, variant, priority,
                                             //  objectIdHash, depositId, archiveSha, wrap(b64u), createdAt}
...     0      0x00 填充至 2048 B 头区结束
2048    var    NCV2D 数据区：
  +0     5      "NCV2D"
  +5     1      version = 3
  +6     4      archiveBoxLen（u32 BE）
  +10    var    archiveBox   = nonce(12) | tag(16) | cipher(archive bytes)
  +…     4      projectionBoxLen（u32 BE；0 允许 = 无 sidecar）
  +…     var    projectionBox = nonce(12) | tag(16) | cipher(gzip(JSON{version,archiveSha,items,dialogItems}))
```

加密与 AAD（`vault2.js:43-64, 428-436, 483-484`）：

```text
box(key, plaintext, aad) = nonce12 | tag16 | AES-256-GCM(key, nonce, aad, plaintext)
wrap   = box(K_g,   DEK32, "hdr|<depositId>|<gen>|<archiveSha>")
archive= box(DEK,   archive, "data|archive|<depositId>|<archiveSha>")
proj   = box(DEK,   gzip, "data|projection|<depositId>|<archiveSha>|proj1")
K_g    = HKDF-SHA256(ikm=root_B(32B), salt=utf8(depositId 的 b64u 字符串), info="dsh-mesh/vault/v2/K|<peerId>|<archiveSha>|<gen>", 32)
```

- 头区固定 2048 B 的意义：`rewrap` 只需 `open(path,'r+')` 写 2048 B + `fsync`（`vault2.js:486-495`），不重写数据区，20 MB 与 500 MB 成本一致。
- 首次写入顺序：先写数据（临时文件 + rename），`single` 模式下先整体写临时 `.tmp` 再 rename（`vault2.js:444-446`）。
- 头 JSON 是明文但字段被 `wrap` 的 AAD 认证（伪造 `gen/depositId/archiveSha` 解包必失败），且不含标题/路径。
- 手机端实现要点：
  - `version` 必须写 **3**；`magic` 必须 `"NCV2"`（`vault2.js:375` 校验）。
  - `depositId` 原样使用 `prepare.vault.depositId`（b64u 16 B），`archiveSha` 用 `prepare.vault.archiveSha`（sha256 hex of archive）。
  - `wrap` 用 `prepare.vault.key`（b64u，K_0）包 DEK；`gen = prepare.vault.gen = 0`。
  - `kind='session'`、`variant=priority`（`dialog`/`none`）、`priority` 同值、`objectIdHash=sha256hex(sessionId)`（`vault2.js:437`）——注意 `sha256(x)` 是 **hex**，与文件名用的 `[:40]` 哈希同源但不同长度。
  - `projectionBoxLen = 0` 是允许的最小实现（dsh 读端 `decrypt` 对 projection 解密失败会静默 `undefined` 并回退 `decodeArchive`，`vault2.js:402-407`、`transfer.js:296-302`）。**建议 v1 就这么做**：首拉只存 archive，冷启动开柜后在 Rust 里 `jlc_decode` 重建 items；投影 sidecar 留到 P2（需要把 `data.js` 的 `projectEvent` 移植成 Rust/Dart，工作量中等）。
- 密钥派生只需要 **HKDF-SHA256 + AES-256-GCM + SHA-256**；Flutter 侧可先在 Dart 实现（`cryptography`/`pointycastle`），但推荐按 §B.2.2 放 Rust（一次跨 FFI 完成）。

### C.3 开柜协议（手机 = A；dsh = B）

首次拉取（= 托管）：

```text
手机 A                                                   dsh B
|-- sessions/export/prepare {sessionId, priority} ------>|
|<-- {transferId, manifest, headerBase64, headerBytes,  |
|     archiveBytes, vault{depositId, gen:0, key:K0,      |
|     archiveSha, expiresAt, sessionCwd}} ---------------|
|-- sessions/export/block {transferId, blockId} ×N ----->|   （数据面走 mesh-bin JLCB 帧）
|<-- mesh-bin 块 ----------------------------------------|
|  按 manifest.offset 拼装 archive，校验 sha256 == archiveSha
|  DEK = random 32B；archiveBox/projectionBox 用 DEK 加密
|  wrap = box(K0, DEK, "hdr|depositId|0|archiveSha")
|  写 <root>/session/<workspace>/<sha40>.ncv2（2048 头区 + NCV2D）
|  清空 K0/DEK；index.json 记 {logicalHash → depositId,gen,bytes,lastUsedAt}
```

热开柜（再次打开同一会话）：

```text
手机 A                                                   dsh B
| 读 2048 B 头：depositId, gen, archiveSha, priority      |
| challenge = random 16B b64u                             |
|-- vault/open {depositId, gen, challenge, archiveSha,    |
|               priority, kind:'session', objectId,       |
|               variant} -------------------------------->|
|                                             校验 ledger/peer/gen/
|                                             archiveSha/kind/variant/policy
|<-- {ok, gen, nextGen, key|keyBox, nextKey|nextKeyBox,   |
|     expiresAt, challenge, fresh, fingerprint, sig,      |
|     payload} ------------------------------------------|
| 验签（Ed25519 B 的 hello 公钥，payload/sig 字段）
| 若 keyBox：用 linkKey 解箱（§C.3.1）
| DEK = unbox(K_gen, header.wrap)
| 解 projectionBox（有 sidecar 优先）；否则解 archiveBox → jlc_decode
| 用 K_{gen+1} 重包 DEK → 写回 2048 B 头区 → fsync
|-- vault/commit {depositId, gen: nextGen} -------------->|  confirmedGen = nextGen
| 清空钥匙；投影进内存 L0
```

错误码（`vault2.js:594-613`）：`unknown / peer-mismatch / revoked / archive-mismatch / kind-mismatch / gen-mismatch / denied / disabled / confirmation-required`。
手机端处置：**确定性拒绝**（`revoked/unknown/peer-mismatch/archive-mismatch/kind-mismatch/gen-mismatch/bad-signature/bad-box/denied`）→ 删本地容器并回退完整 JLC 拉取（与 `transfer.js:315-317` 一致）；**暂时性失败**（断链、B 离线、超时、`disabled`、`confirmation-required`）→ 保留容器，下次重试。

#### C.3.1 X25519 链路票据（若手机在 hello 带 `xpk` 则必须实现）

`link-crypto.js` 的算法逐字抄录：

```text
linkKey = HKDF-SHA256(ikm=X25519(ephA_priv, ephB_pub), salt=utf8(helloNonce),
                      info=utf8("dsh-mesh/vault/v2/link|" + sorted([deviceA, deviceB]).join("|")), 32)
keyBox  = AES-256-GCM(linkKey, nonce12, K_g,
                      aad=utf8("dsh-mesh/vault/v2/wrap|<depositId>|<gen>|<archiveSha>|<A.deviceId>")).b64u
xpk     = base64url(SPKI DER of X25519 public)
xsig    = Ed25519_sign("HELLO_CTX|<nonce>|<deviceId>|<xpk>")
```

- 服务端行为：`if (result?.ok && entry.linkKey) { seal keyBox/nextKeyBox; delete result.key/result.nextKey }`（`mesh.js:659-666`）——**手机带 xpk 后拿不到明文钥匙**。
- AAD 里的 `gen` 是**请求时的 `local.header.gen`**（`transfer.js:282`），不是 ack 的 `nextGen`；`selfDeviceId` 是 A 自己的 deviceId。
- hello/hello-ack 需要同时保留原 `sig`（`HELLO_CONTEXT|nonce|deviceId`）并新增 `xpk/xsig`；旧版本忽略新字段。手机 v1 可以先**不带 xpk**（拿明文票据，仍在 DTLS+Ed25519 认证通道内），P2 再补 X25519 求等价；但**不要**带 xpk 却不实现开箱——那样 dsh 会删掉明文钥匙，手机直接拿不到 K_g。

### C.4 Android 文件管理器可见性（大小/日期可见、内容不可读）

需求：目录固定、文件管理器能打开看到加密数据（有大小和日期、看不到内容）。

| 方案 | 路径 | 可见性 | 写入方式 | 评价 |
| --- | --- | --- | --- | --- |
| **外部私有目录** | `/storage/emulated/0/Android/data/<pkg>/files/...` | Android ≤10 文件管理器可见；**Android 11+ 系统「文件」App 隐藏 `/Android/data`**（部分三方管理器可见） | `getExternalFilesDir()` 直接 File IO | 零权限最省事，但**不满足「系统文件查看器可见」**（11+） |
| **Documents 公共目录**（推荐） | `/storage/emulated/0/Documents/NightCruising/vault/...` | ✅ 系统「文件」App 完全可见（大小/日期/目录树） | ①`MANAGE_EXTERNAL_STORAGE` 直写（自签名侧载，无 Play 限制）②SAF `ACTION_OPEN_DOCUMENT_TREE` 持久授权 + `DocumentFile`/`ContentResolver` 流式写 | 内容本身是密文，公共目录不降低机密性；目录名可读反而符合需求 |
| 应用私有内部目录 | `/data/data/<pkg>/files/...` | ❌ 完全不可见 | File IO | 不满足需求，只能放 `root.key`/索引等机密元数据 |
| MediaStore Downloads | `content://downloads/...` | ✅ 下载/文件 App 可见 | MediaStore API | 每次写要建记录，重写 2048 B 头区不方便（头区原地 `r+` 不适合 MediaStore 流）→ 不选 |

推荐组合：

1. 容器文件 → **`/storage/emulated/0/Documents/NightCruising/vault/<device>/session/<workspace>/<sha40>.ncv2`**（`MANAGE_EXTERNAL_STORAGE` 或 SAF 二选一，P2 起按是否只出侧载包决定；SAF 更合规但需要 Dart 侧 `DocumentFile` 逐个 `createFile`，Tauri 侧需要 Android 原生插件）。
2. 索引/配置 → 应用私有区（`getFilesDir()`），避免用户在文件管理器里误改/误删索引（索引丢了可从 `.ncv2` 头重建，见设计稿 §6.2）。
3. 目录下放 `.nomedia`；容器文件名保持哈希，**不要把标题写进 xattr/扩展属性或任何旁路文件**。
4. 头部 2048 B 全是 JSON 明文（仅随机 `depositId`/哈希/代次），不含标题与路径 —— 即便被 hex 打开也读不到会话内容。
5. Android 外部存储没有 `0600` 语义；机密性全部由「`.dat`/数据区是 AES-GCM 密文 + `K_g` 只在 dsh 内存」承担（设计稿 T1）。手机丢失 = 拿到密文，没有 dsh 放行打不开。

### C.5 与 dsh 侧 hosted vault 的 RPC 白名单差异

| op | 方向 | 手机 v2 | 说明 |
| --- | --- | --- | --- |
| `sessions/export/prepare` | 手机→dsh | ✅ 必须 | 返回 `vault` 托管字段（当前**无条件**返回，无 caps 门控；见 §A.5） |
| `sessions/export/block` | 手机→dsh | ✅ 必须 | 数据面 `mesh-bin` |
| `sessions/export/cancel` | 手机→dsh | ✅ 必须 | 取消/释放 |
| `sessions/export/ack` | 手机→dsh | ⭕ 建议新增 | 设计稿 §3 有、实现无；手机弱网断点续传需要 |
| `vault/open` | 手机→dsh | ✅ 必须 | ticket |
| `vault/commit` | 手机→dsh | ✅ 必须 | 两阶段提交 |
| `vault/status` | A→B | ❌ 不用 | 只给面板聚合展示，手机无 B 侧入口 |
| `vault/revoke` / `vault/host/*` / `vault/pending` | B 本地 UI | ❌ 不移植 | 审批/撤销/审计/根密钥都在 dsh 桌面；设计稿 §12.1 明确「审批、撤销、重置根密钥不在 RPC 白名单内」 |
| 手机作为服务端提供的 op | — | ❌ v2 不提供 | 手机是纯客户端；不监听 mesh RPC（除非后续做「电脑看手机」） |

`hello` 现状与建议：现有字段只有 `{nonce, dev, name, v, pk, sig, xpk, xsig}`（`mesh.js:363-386`），**没有 `caps`/`deviceType`**；手机端 v2 若要「让 dsh 面板显示为手机」，需要 dsh 侧加 `deviceType/platform/appVersion` 字段（§E.1），加之前只能靠 `name`/`v` 区分。`xpk/xsig` 是否携带由手机自己决定（§C.3.1）；dsh 侧 `vaultRelease` 默认 `auto`（`mesh.js:80`）即可（个人自用）；手机被撤销后立即删容器回退。

### C.6 v1 最小闭环（「远端放在手机端的远端保险柜设置」）

必须做（P2 范围）：

1. **设置项**：保险柜根目录（预置 `Documents/NightCruising/vault`，可换，换前要求容器为空——`setRoot` 语义）、总用量（字节/容器数）、清空保险柜、过期策略展示（`vaultMaxAgeDays`/`vaultMaxBytes` 手机侧自管，不必与 dsh 一致）。
2. **容器列表**：按设备 → 工作区 → 会话（哈希短名 + 大小 + 最后打开时间）；**不提供明文内容查看**（与 dsh 面板「只报聚合」的约束一致；手机若要展示会话内容走「远端工作区」页面，不从这里读明文文件）。
3. **托管**：JLC 完整拉取成功后自动落 `.ncv2`（用户不需要额外点「托管」按钮，与设计稿 §9「托管是使用过程的副产物」一致）。
4. **开柜**：打开会话优先本地容器 → `vault/open` → 解 sidecar/archive → `rewrap` → `commit`；失败按 §C.3 分流。
5. **删除/清空**：删本地容器 + 索引；不通知 dsh（B 侧条目按老化清理，设计稿 §7.5）。
6. **不含**：B 侧策略（auto/confirm/deny）、审批队列、撤销他人、根密钥重置、审计 `releases`、目录 pending 倒计时、离线通行证（`vaultPassTtlMs`）、`split` 模式、`kind=radio/game`。

依赖顺序：手机端 mesh 传输（调研①②）→ JLC FFI（§B.2）→ 保险柜 A 侧（本节）。保险柜不阻塞远端工作区浏览（浏览可只走分页 `sessions/events`）。

---

## D. 「远端工作区」功能清单（dsh 面板 → 手机端 v2）

### D.1 面板现有功能点逐条（来源：`plugins/account-mesh/client.js`、`src/routes.js`、`src/tools.js`）

| # | 功能 | dsh 实现 | 手机 v2 处理 |
| --- | --- | --- | --- |
| 1 | 面板标题/只读说明 | `client.js:27` `panelTitle:'远端工作区'`、`readOnly` | ✅ 必须（抽屉页「远端工作区」） |
| 2 | 账号登录态 | `/api/state` → `signedOut` | ✅ 必须（见调研②） |
| 3 | 本机设备信息（设备名/ID/指纹/数据目录） | `/api/state` | ✅ 必须（设置页） |
| 4 | 发现状态（本机地址、Tailscale 可用/不可用、通道：组播/广播/本机/Tailscale） | `channels()`、`tailscaleStatus()` | ⭕ 简化：只显示「已发现/已连接 + LAN/Tailscale 来源」；组播计数/通道细节后置 |
| 5 | 测试局域网 / 测试 Tailscale / 刷新网络 | `/api/probe`、`/api/refresh-network` | ❌ 手机端不做（用系统网络状态替代） |
| 6 | 对端设备列表（在线/离线/已信任/待确认/已撤销） | `mesh.state().peers` | ✅ 必须 |
| 7 | 设备详情（ID/地址/来源/RTT/配对码/信任时间/最后在线/指纹/认证状态） | `/api/state` peerViews | ✅ 必须（RTT 必显；配对码见调研①） |
| 8 | 信任 / 撤销信任（二次确认）/ 重连 / 刷新 | `/api/pair`、`/api/forget`、`/api/reconnect` | ✅ 必须（信任/撤销；重连合并到下拉刷新） |
| 9 | 信任申请弹窗（设备名/ID/指纹/地址，信任/拒绝并撤销） | `/api/trust-request` | ✅ 必须（手机作为 A 也可能被 dsh 拒绝/要求确认——按调研①结论） |
| 10 | 工作区树（peer → workspace：名称/path；会话数） | `/api/tree` → `workspaces/list` + `sessions/list` | ✅ 必须（抽屉二级：设备→工作区→会话） |
| 11 | 会话行（标题、live、创建时间、cwd、会话 ID、数据量） | `/api/tree` | ✅ 必须（标题/时间/大小；会话 ID 可复制） |
| 12 | 树宽可拖拽 | `client.js:resizeTree` | ❌ 手机不做（flex 抽屉） |
| 13 | 会话详情 · 对话 tab（user/assistant、thinking 可折叠、工具结果计数、错误计数） | `/api/transcript` → `sessions/events` + `data.js projectEvent` | ✅ 必须（thinking 折叠保留） |
| 14 | 会话详情 · 轨迹 tab（消息/思考/工具调用/结果/错误全事件） | 同上 | ⭕ 后置（P4 或 v2.x；手机屏小，先只做对话） |
| 15 | 会话索引（`sessions/index`：seq/时间/角色/字节，用于估算体积与规划读取） | `/api/sessions/index` | ⭕ 后置（内部可用于「预计体积」提示，不必做 UI） |
| 16 | 分页缓存（`fromCache`/`fromRemote` 标记） | `routes.js` 页缓存 | ⭕ 后置（手机做内存 LRU 即可，不显示标记） |
| 17 | 强制刷新（绕过缓存重新拉） | `?force=1` | ✅ 必须（下拉刷新语义） |
| 18 | JLC 拉取完整会话 | `POST /api/fetch` → `transfer.fetch` | ✅ 必须（点会话即后台拉，进度条） |
| 19 | 拉取进度（已收块/总块/百分比） | `fetchProgress` | ✅ 必须（进度条 + 百分比） |
| 20 | 对话先到（`dialogReady`，折叠区「拉取中」不可展开） | `transfer.js` dialog job | ✅ 必须（需求明确） |
| 21 | 拉取完成/失败提示 | `fetchComplete`/`fetchFailed` | ✅ 必须 |
| 22 | 分段 JSONL 拉取回退（`fetchSegmented`） | `mesh_session_read` 分页 | ⭕ 后置：JLC 随包必然可用；仅当 native 加载失败才回退（保留一个「逐页浏览」降级路径即可） |
| 23 | 传输方式显示（JLC/JSONL、已收/已发/调用次数） | `/api/state.transfer`、`transferValue` | ✅ 必须（简化：JLC/降级 + RTT；字节计数后置） |
| 24 | 启用/停用 JLC 巡航加速 | `POST /api/codec` | ❌ 手机不做（无插件市场/版本概念，JLC 随包） |
| 25 | 托管保险柜卡（已加密字节/容器数/清空） | `/api/vault/host`、`/api/vault/clear` | ✅ 必须（§C.6） |
| 26 | 保险柜目录选择/打开目录 | `/api/vault/host/root`、`/api/vault/host/open` | ✅ 必须（选择目录；「打开目录」用系统文件管理器 Intent） |
| 27 | 待确认开柜倒计时（B 侧 `confirm`） | `/api/vault/host` pending | ❌ 不做（手机是 A，不审批） |
| 28 | 撤销某设备托管（B 侧） | `/api/vault/revoke` | ❌ 不做（B 侧） |
| 29 | 开柜审计 `releases`（B 侧最近 N 次） | `/api/vault/releases` | ❌ 不做（B 侧） |
| 30 | 本机测试连接端（无真实对端时用本机会话渲染） | `/api/local-test` | ⭕ 后置（真机联调时有用，可保留一个隐藏开关） |
| 31 | 站点链接（下载/精选配置） | `/api/site-links` | ❌ 手机不做（v1 已内置站点资源） |
| 32 | 只读边界提示（无写/prompt/bash 通道） | `readOnly` | ✅ 必须（首屏一行说明） |
| 33 | mesh 工具（`mesh_peers/session_list/session_read/workspace_list/file_read` 等） | `src/tools.js`、`src/mcp.js` | ❌ 手机不暴露 agent 工具（无 agent） |

### D.2 手机端 v2 必须移植 vs 后置（收敛结论）

- **必须（P1，远端工作区）**：#1–#3、#6–#11、#13、#17–#21、#23、#32。
- **必须（P2，保险柜）**：#25、#26。
- **后置**：#4（简化）、#14、#15、#16、#22、#30。
- **不做**：#5、#12、#24、#27–#29、#31、#33。

### D.3 手机端信息架构（对齐 04 文档第 5 条 flex+抽屉）

```text
抽屉（Drawer）: 电台 | 小游戏 | 远端工作区 | 保险柜 | 通知审批 | 设置
远端工作区页: Column[
  Expanded[ Row[ 设备列表（窄，可折叠） ｜ Expanded[ 工作区/会话列表 ] ] ]
  Expanded[ 会话详情（对话 tab；thinking 折叠） ]
]
顶部工具条：连接状态（LAN/Tailscale）· RTT · 拉取进度 · 刷新
保险柜页: 用量卡 · 根目录（选择/打开）· 设备/工作区/会话树（哈希名+大小+日期）· 清空
```
全部 `Expanded`/`Flexible`，只有列表与对话区可滚动；会话详情不做内嵌网页。

### D.4 对应 account-mesh RPC 一览（手机端要实现的调用）

| 用途 | RPC | 入参 |
| --- | --- | --- |
| 工作区列表 | `workspaces/list` | `{}` |
| 会话列表（按工作区分组） | `sessions/list` | `{limit≤500, offset, workspace?}` |
| 会话索引 | `sessions/index` | `{sessionId}` |
| 分页事件 | `sessions/events` | `{sessionId, fromSeq, limit≤500}` |
| 文件浏览 | `files/list` / `files/stat` / `files/read` | `{path}` / `{path}` / `{path,offset,limit≤2000}` |
| JLC 拉取 | `sessions/export/prepare` / `block` / `cancel`(+建议 `ack`) | §A.5 |
| 开柜 | `vault/open` / `vault/commit` | §C.3 |
| 汇总/设备 | `summary`（`mesh.js:describeForPeer`）或 hello 中的 peer 信息 | — |

手机端**不需要**实现服务端 op（它不监听 RPC）；如果未来要「电脑看手机」，再补白名单。

---

## E. 跨工程改动清单与阶段划分

### E.1 `deepseek-harness-night-cruising`（account-mesh）

| 文件 | 改动 | 必要性 |
| --- | --- | --- |
| `plugins/account-mesh/src/transfer.js` | 新增 `sessions/export/ack` 处理 + 发送端按 `receivedBlocks` 只重发缺口；`MAX_BINARY_PAYLOAD` 对手机端（DataChannel 窗口小）可调 | 建议（弱网续传） |
| `plugins/account-mesh/src/mesh.js` | 新增手机字段：hello/hello-ack 增加 `deviceType:"phone"/platform/appVersion`（`caps` 目前不存在，可一并加）；`describeForPeer()` 增加 `deviceType`；`vault/open` 回包对**无 xpk 的手机**保留明文 `key/nextKey`（现状已如此，无需改） | 必须（否则手机无法被识别/面板看不到 phone） |
| `plugins/account-mesh/src/data.js` | 无需改（只读 op 白名单已覆盖手机需要） | — |
| `plugins/account-mesh/src/vault2.js` | 无需改（A 侧格式与协议对端无关）；若手机端 v1 只存 archive（projectionBoxLen=0），读端已容错 | — |
| `plugins/account-mesh/client.js` | 面板显示 phone peer 类型图标 / RTT（V2-2） | 必须（展示需求） |
| `plugins/account-mesh/src/routes.js` | `/api/state` 增加 phone 字段（可选） | 按 D4 |
| `plugins/mobile-bridge/` | 新增（弹窗通知，另一任务线） | 独立 |

### E.2 `jsonl-native-compress`

| 文件 | 改动 | 必要性 |
| --- | --- | --- |
| `test/rust/src/archive.rs:125-133` | 修 32 位 `usize` 溢出（`cfg(target_pointer_width)`），否则 armv7/i686 编不过 | **必须**（universal APK） |
| 新增 `test/ffi/`（`jlc-ffi` crate） | `crate-type=["cdylib","staticlib"]`；C ABI（§B.2.1）+ panic 兜底 + 错误码 + `jlc_version` | 必须（Flutter） |
| 新增 `test/ffi/src/ncv.rs`（或独立 `ncv` crate） | NCV2S 容器读写（AAD/派生/2048 头区/rewrap）+ `aes-gcm/hkdf/sha2/base64` 依赖 | 必须（手机保险柜） |
| 新增 `docs/daily/20261129/*-移动端构建与黄金向量.md` | 4 ABI 构建命令、产物、`jlc_version`、黄金向量（固定输入 → encode 字节哈希 → decode 回原文） | 必须 |
| `test/bindings/napi/*` | 不改（dsh 桌面继续用） | — |
| `test/rust/Cargo.toml` | 保持 `rlib`（Tauri 用 `path` 依赖即可）；不把 `cdylib` 塞进核心 crate | — |

> 关键：**不要**为了 Flutter 把 `cdylib` + unsafe 直接写进 `jlc`（`#![forbid(unsafe_code)]`）；新增 wrapper crate 是唯一干净路径。

### E.3 本仓库 `night-cruising-apps`

| 目录 | 改动 |
| --- | --- |
| `apps/flutter/lib/native/`（新增） | `DynamicLibrary.open('libjlc_ffi.so')` + 手写 FFI 绑定 + isolate 封装 + `jlc_version` 校验 |
| `apps/flutter/android/app/src/main/jniLibs/<abi>/` | 4 ABI `libjlc_ffi.so`（若 32 位未修则只有 `arm64-v8a`/`x86_64`） |
| `apps/flutter/tool/build_jlc_android.sh`（新增） | §B.2.3 构建脚本 |
| `apps/flutter/pubspec.yaml` | 新增依赖：`ffi`（Dart 官方包）、`path_provider`（私有目录）、`flutter_secure_storage`（设备私钥/令牌）、`flutter_local_notifications`、`flutter_webrtc`（调研①结论）、文件选择（SAF）按需 |
| `apps/flutter/lib/pages/`（新增） | `remote_workspace_page.dart`、`vault_page.dart`、`settings_page.dart` 扩展 |
| `apps/flutter/lib/core/`（新增） | mesh 协议、JLC 拉取状态机、NCV2 调用、索引与 LRU |
| `apps/tauri/src-tauri/Cargo.toml` | `jlc = { path = "../vendor/jlc" }`（vendored）+ `aes-gcm/hkdf/sha2/base64/serde` |
| `apps/tauri/src-tauri/src/lib.rs` | `#[tauri::command]`：`jlc_encode/decode/manifest/block`、`vault_store/open/rewrap/delete/list`、`vault_root_set/open` |
| `apps/tauri/web/`（新增页面） | 抽屉 + flex 布局的远端工作区/保险柜页面（替换/扩展 v1 入口页） |
| `scripts/`（新增） | `build-jlc-android.sh`（两端共用）、`verify-jlc-golden.mjs`（与 dsh `test:jlc` 同源向量） |
| `package.json` / `pubspec` 版本 | v2 版本递增（AGENTS：每次打包 bump） |

### E.4 阶段划分（与 `00-第二版开发计划.md` §5 对齐，仅列本文件相关项）

| 阶段 | 本文件范围内容 | 验收 |
| --- | --- | --- |
| P0（协议对齐） | 写死「JLC 黄金向量 + NCV2S 黄金向量」：固定 JSONL → encode 字节 sha256、固定 archive → ncv2 字节 sha256；dsh 与手机端各跑一次比对 | 双方 sha256 一致 |
| P1（数据面） | `jlc-ffi` 落地 + 4 ABI 构建 + Android 设备上 `dlopen`+encode/decode 跑通；flute/tauri 远端工作区浏览 + JLC 拉取进度 | 真机拉取 7 MB 会话成功且字节一致 |
| P2（保险柜） | NCV2S A 侧 store/open/rewrap/commit/delete/index；固定目录；开柜 ≤2 KB 网络 | 二次打开网络字节 ≤2 KB；文件管理器可见大小/日期；无 dsh 放行打不开 |
| P3（通知/审批） | 不在本文件（另一任务线） | — |
| P4（UI/打包） | 抽屉+flex 页面、尺寸/日期可见性、`.nomedia`、版本 bump、双 APK | 04 文档第 5/6 条验收 |

---

## F. 风险

| # | 风险 | 影响 | 对策 |
| --- | --- | --- | --- |
| F1 | **ABI/32 位编译**：`archive.rs:129` 让 armv7/i686 编不过（实测） | universal APK 失败；只能 arm64-only | 修 2 行（§B.4）；CI 先跑 4 ABI `cargo build`；保留 `abiFilters` 降级预案 |
| F2 | **内存**：JLC 解码一次性 `archive + JSONL + items` 全部驻留；20 MB 档案常 100 MB+；手机 LMK 会杀进程 | 拉取失败/闪退 | 限制单会话大小阈值（如 >64 MB 提示「仅浏览分页」）；P1 用 `decode_partial`（dialog 层）先渲染；L0/L1 缓存上限手机设 32–64 MiB（不要用 dsh 的 256 MiB 默认）；大档案在 isolate 后台解码 |
| F3 | **密钥保管**：手机 A 侧只有密文；`K_g` 必须 dsh 在线发放（无离线通行证时） | dsh 离线 → 手机打不开缓存（需求可接受但用户会困惑） | UI 明确「需要电脑在线放行」；`vaultPassTtlMs`（离线通行证）默认关闭，需要时按设计稿 §15.2 的显式开关（等价于把 K_g 用手机设备公钥包到手机盘，安全性下降，必须二次确认） |
| F4 | **后台/Doze**：Android 后台 socket 被冻结、长时间块拉取中断 | 拉取"卡住"、vault/commit 丢失 | 拉取放前台服务（Tauri：Rust 侧 + ForegroundService；Flutter：`flutter_foreground_task` 类插件），显示通知；断点续传依赖 `sessions/export/ack`（需 dsh 支持）；`vault/commit` 失败不致命（下次 open 带新 gen 自愈，设计稿 §7.3） |
| F5 | **文件格式兼容**：NCV2S 版本 3 / 头 JSON 字段 / 三个 AAD 串 / base64url 与 hex 混用（`archiveSha` 是 hex，`depositId`/`key`/`wrap` 是 b64u） | 容器互不认、开柜失败 | 黄金向量 + `jlc_version`/`ncv_version` 常量校验；手机端**只写 version 3**；dsh 升级容器版本时手机端必须同步（写进跨工程变更记录） |
| F6 | **原地改头的崩溃窗口**：`rewrap` 用 `r+` 写 2048 B 头 + `fsync`（`vault2.js:486-495`），不是 rename 原子替换；写到一半掉电 → 头半新半旧 | 容器不可开 | 按设计稿「认证失败即回退完整拉取」（`transfer.js:315-317`）；手机端可在写头前后各存 2048 B 备份到私有区，失败重试一次；长期建议 dsh 改原子写（低优先） |
| F7 | **FFI 内存/panic**：Dart 误用 `free`、跨 isolate 传指针、Rust panic 穿过 FFI | 崩溃/UB | C ABI 只暴露「bytes 结构 + 显式 free」；每个函数 `catch_unwind`；`panic` 保持 unwind；绑定层写 Dart 侧单测（allocate/free 配对） |
| F8 | **X25519 票据**：手机带 `xpk` 却不实现开箱 → dsh 删掉明文 `key/nextKey`，手机永久 `bad-box` | 保险柜不可用 | 见 §C.3.1：v1 不带 xpk（明文票据）；P2 一次性把 X25519+HDF+AES-GCM 一起上，并写黄金向量 |
| F9 | **外部存储可见性/权限**：`MANAGE_EXTERNAL_STORAGE` 在部分 ROM/商店被限；SAF 持久授权丢失（重启/清数据） | 目录不可写/用户看不到文件 | `#rootError` 同款处理：目录不可写 → 设置页引导重选（对应 dsh 的 pending 机制，手机端简化为提示）；默认 Documents + 可选 `getExternalFilesDir()` 回退 |
| F10 | **JLC 性能未在 ARM 实测**：zstd -9 编码在手机上可能 3–10× 慢于桌面；大会话 encode 在 dsh（桌面）侧，手机只做 decode/加密 | 首屏慢 | 手机只 decode（不 encode，除非未来「手机作为发送端」）；benchmark 见 P1 验收；必要时 dsh 侧用 `priority=dialog` 减小手机解码量 |
| F11 | **协议漂移**：手机端复制了一份 dsh 的 JS 协议（transfer/vault），dsh 改字段手机不知道 | 连不上/开不了柜 | 以 `plugins/account-mesh/src/*.js` 为唯一事实源 + 黄金向量 + 版本握手字段（`protocol:1`、`appVersion`）；跨工程变更记录强制同步 |

---

## G. 待验证清单（交给实现阶段）

1. Android 真机 `dlopen libjlc_ffi.so` + golden vector encode/decode（本轮只验证编译/符号/依赖）。
2. armv7/i686 修复后的 4 ABI 构建与安装包体积实测。
3. `NCV2S` 手机写 → dsh 读 / dsh 写 → 手机读的**双向字节级互认**（同一 `prepare` 产物两边各存一次，比对）。
4. 手机端 `vault/open` 的票据路径：无 xpk（明文）vs 带 xpk（linkKey）各跑一次；确认 dsh 端 `delete result.key` 行为。
5. `MANAGE_EXTERNAL_STORAGE` vs SAF 在目标 ROM（用户手机）上的可见性与可写性。
6. 20 MB/100 MB 档案在目标机型的 decode 时间与内存峰值（决定 §F2 阈值）。
7. `sessions/export/ack` 若实现，断网 30 s 后续传的实测行为。

---

## 附录：证据索引（源码路径 + 行号）

| 事实 | 证据 |
| --- | --- |
| JLC 常量/结构/API | `../jsonl-native-compress/test/rust/src/archive.rs:29-37,48-270,383,1116-1400`；`src/lib.rs:24-32`；`src/error.rs` |
| JLC 依赖与 profile | `../jsonl-native-compress/test/rust/Cargo.toml:1-16` |
| napi API/字段 | `../jsonl-native-compress/test/bindings/napi/{Cargo.toml,src/lib.rs,README.md}` |
| JLC 压缩率/结论 | `../jsonl-native-compress/docs/daily/20261124/00-索引与结论.md`「关键数字速览」 |
| 块传输协议 | `../deepseek-harness-night-cruising/plugins/account-mesh/src/transfer.js:20-51,171-245,248-458`；`docs/daily/20261126/02-P3块传输集成设计.md` §3-§5 |
| NCV2S 常量/布局/路径 | `.../src/vault2.js:27-41,71-105,115-128,415-457,480-506,519-533` |
| K_g 派生 / ledger / hostOpen / commit | `.../src/vault2.js:544-588,591-657` |
| 保险柜配置/策略/状态 | `.../src/vault2.js:700-776`；`docs/托管保险柜与本地缓存.md` §11 |
| 设计稿（容器/协议/缓存/落盘/白名单） | `.../docs/托管保险柜与本地缓存.md` §5-§12, §18 |
| 旧 NCV1 `.ncv` | `.../src/vault.js:19-25,178-198` |
| 链路密钥/票据封装 | `.../src/link-crypto.js:1-41`；`.../src/mesh.js:367-382,587-620,654-666,767-771` |
| 远端工作区面板 | `.../client.js:20-200,516,608,684-700,1683-1890` |
| 面板/HTTP 路由 | `.../src/routes.js:36-274` |
| RPC 白名单（数据面） | `.../src/data.js:272-300` |
| 交叉编译实测 | 本机 `/tmp/jlc-mobile-probe`（crate + probe lib.rs）与 `/tmp/jlc-probe-target/<target>/release/` 产物；NDK `28.2.13676358` |
| 04 需求第 4/6 条 | `docs/daily/20261129/04-手机端建立lan+tailscale连接且自带jlc压缩.md:9,13` |
| v2 计划 D5/D6 | `docs/daily/20261129/v2/00-第二版开发计划.md` §3.2、§4.2 |
