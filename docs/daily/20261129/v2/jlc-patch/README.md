# JLC 原生库移动端化 — patch 包（J1/J2/J3）与 4 ABI 产物

> 任务：`task-19`（P1-JLC）。产出先落在工作区，由 lead 提权写入父工程
> `../jsonl-native-compress`；本目录**不是**可编译的仓库副本，而是「patch + 完整新文件 + staging 产物 + 黄金向量」的交付包。
> 生成时间：2026-11-29（UTC 2026-11-28T20:11:25Z）；工具链：rustc 1.100.1、NDK 28.2.13676358、Flutter/Dart 侧尚未接入（P1 后续）。
> 研究依据：`docs/daily/20261129/v2/research/03-保险柜与JLC原生库调研.md` §A/§B/§C。

## 0. 一句话结论

`jlc` core 的 32 位溢出已修（J1），新增的 `test/ffi` crate（J2）把 JLC1 编解码 + NCV2S 保险柜容器（J3）封成 C ABI，**4 个 Android ABI 全部编译通过**（arm64-v8a / armeabi-v7a / x86_64 / x86，含此前失败的 32 位目标），产物 1.06–1.33 MB/ABI（strip 后，16 KB 页对齐），并且**与 dsh 侧真实实现互认**：Node `HostedVault` 写的容器 Rust 能解、Rust 写的容器 Node 能解、`K_g` 派生逐字节一致、rewrap 后旧钥匙失效；JLC archive 与 dsh napi 绑定编码结果**逐字节相同**。C ABI 冒烟 20/20、跨语言向量 23/23 全绿。

## 1. 产物清单

### 1.1 patch 与新增源码（父工程应用对象）

| # | 文件/目录 | 类型 | 说明 |
| --- | --- | --- | --- |
| J1 | `patch/J1-32bit-decode-limits.patch` | unified diff（`a/test/rust/src/archive.rs`） | `DecodeLimits::default()` 的 `16 GiB` 常量在 32 位 `usize` 上常量溢出，改为 `cfg(target_pointer_width)` 双分支常量 |
| J2+J3 | `files/test/ffi/`（6 个文件） | 完整新增文件 | `Cargo.toml`、`src/lib.rs`（C ABI）、`src/ncv.rs`（NCV2S/NCV2D v3）、`src/bin/jlc-ncv-tool.rs`（向量驱动）、`include/jlc.h`（C 头）、`Cargo.lock`（已锁定） |

`files/test/ffi/` 逐文件：

| 文件 | 行数 | 内容 |
| --- | --- | --- |
| `Cargo.toml` | 40 | `jlc-ffi` 包，`[lib] name="jlc"` + `crate-type=["cdylib","staticlib","rlib"]`；`panic="unwind"`（C ABI 必须能 catch）；依赖 aes-gcm/hkdf/sha2/base64/serde/serde_json/zeroize/getrandom；core 以 `jlc-core = { package = "jlc", path = "../rust" }` 别名引入 |
| `src/lib.rs` | 872 | 20 个导出符号：`jlc_version/last_error/bytes_free`、`jlc_encode[+with_progress]`、`jlc_decode[+partial/staged]`、`jlc_manifest/inspect/block/scan_truncated/block_progress_code`、`ncv_version/derive/store/read_header/open/rewrap/delete`；每个入口 `catch_unwind`，thread-local 错误串 |
| `src/ncv.rs` | 538 | NCV2S 容器：2048 B 头区 + NCV2D v3（archive/projection 双 box）、AES-256-GCM（`nonce12|tag16|cipher`）、HKDF-SHA256 `K_g`、`rewrap` 只重写 2048 B 头区 + `fsync`、原子安装（tmp+rename，0600） |
| `src/bin/jlc-ncv-tool.rs` | 297 | 开发/向量 CLI：encode/decode/manifest/inspect/scan/block/sha256/derive/store/read-header/open/rewrap，供 Node 交叉验证脚本调用，**不随 APK 分发** |
| `include/jlc.h` | 100 | C 头：`jlc_bytes{ptr,len}`、错误码 `0/-1..-9`、所有权与线程安全契约、进度回调类型、全部函数声明 |

### 1.2 构建产物 staging（`staging/`，apps 从这里拷）

| ABI | 文件 | 磁盘大小 | SHA-256 |
| --- | --- | ---: | --- |
| arm64-v8a | `jniLibs/arm64-v8a/libjlc.so` | **1,130,376** | `a5ddc66a47a8e6832e5df21af06224f5ec4c348e362e2b5856c17b75bf9c7d98` |
| armeabi-v7a | `jniLibs/armeabi-v7a/libjlc.so` | **1,055,600** | `36c286ea2adaec4909eda1c0314bb1b7f075ace06258d838a8e2341323ee03a2` |
| x86_64 | `jniLibs/x86_64/libjlc.so` | **1,275,424** | `7f82faec0fa3eb73bc838f357956746a84fe74d30309fbc580d765a09e22bb74` |
| x86 | `jniLibs/x86/libjlc.so` | **1,326,928** | `3f1e0b5885f96c46acb721b4c8a76e4b2400dfd0a9d18b630c6d3426de89a963` |

- 每个 ABI 同时保留未 strip 的 `libjlc.so.debug`（用于 NDK 符号化，**不要**打进 APK）。
- 静态库（Tauri 可直接 `-l jlc` 或把 `test/ffi` 当 `rlib` 依赖）：`static/<triple>/libjlc.a`（24.3–29.8 MB，未 strip，含 zstd/Crypto 目标文件）。
- 全部 4 个 `.so`：**20/20 个 `jlc_*`/`ncv_*` 符号导出**、`NEEDED` 只有 `libc.so`/`libdl.so`（zstd 静态链入，无 `libzstd.so` 依赖）、`LOAD` 对齐 **0x4000**（满足 Android 15 的 16 KB 页要求）。
- `staging/artifacts.json`：机器可读清单（每个产物的 bytes/sha256/triple/ABI/符号表/NEEDED/未 strip 尺寸）。
- `staging/host/libjlc.dylib`（1,273,888 B，`420741aebb77e3da3891d15db2781db62fce31e1e4a9b9a95e6087b2e01206b6`）+ `host/jlc-ncv-tool` + `host/cabi-smoke-report.json`（20/20 PASS）。
- `staging/verify-report.json`：跨语言向量报告（23/23 PASS）。

### 1.3 黄金向量（`vectors/jlc/`）

| 文件 | 说明 |
| --- | --- |
| `sample.jsonl`（138,386 B） | 确定性样例：session 头 + 1200 事件（含 tool 事件），sha256 `4891d9f354db20b9…`（完整值见 `vectors.json`） |
| `sample.jlc`（5,308 B，3 块） | Rust `encode --priority dialog` 产物，sha256 `ad59cc96e1112d7d…`；**与 dsh napi `encode` 逐字节相同** |
| `sample.block0.bin` | `manifest.offset` 起的「60 B 块头 + 压缩负载」切片，用于校验随机访问 |
| `sample.truncated.jlc` | 截到 60% 的归档：scan 报 `availableBlocks=1 / missing=[1,2] / tornBlock=1`，`decode` 必失败 |
| `sample.projection.gz` | Rust→Node 方向的投影 sidecar（gzip JSON） |
| `ncv2s/node-single.ncv2`（7,605 B） | **dsh 真实 `HostedVault.store`** 写出的 NCV2S 容器（depositId/K 值见 vectors.json） |
| `ncv2s/rust-single.ncv2`（7,398 B） | Rust `ncv_store` 写出的容器（无投影成员） |
| `ncv2s/rust-single-projection.ncv2`（7,557 B） | Rust 写出的容器（带投影成员） |
| `vectors.json` | 上述全部文件的 sha256/大小/header/K_0/K_1/depositId/rootKey 与 manifest 快照 |
| `verify-report.json` | 23 条断言逐条 PASS 证据 |

## 2. 验证证据（命令可复现）

### 2.1 J1：4 个 Android target 编译

```sh
source .toolchain/env.sh
# 对拍环境：把父工程 test/ 复制到 /tmp/jlc-build，应用 J1 patch + 拷贝 files/test/ffi
bash scripts/v2/jlc/build-android.sh --source /tmp/jlc-build
```

实测（`staging/artifacts.json`）：`aarch64-linux-android` ✅、`armv7-linux-androideabi` ✅（修复前 ❌）、`x86_64-linux-android` ✅、`i686-linux-android` ✅（修复前 ❌）。J1 patch 干跑：`patch -p1 --dry-run < patch/J1-32bit-decode-limits.patch` 在父工程副本上成功。

### 2.2 J2：Rust 单测 + C ABI 冒烟

```sh
cd <parent>/test/ffi && cargo test --release --lib     # 5/5 passed
python3 scripts/v2/jlc/smoke_cabi.py --lib docs/.../staging/host/libjlc.dylib
# -> {"ok": true, "checks": 20, "failed": 0}
```

覆盖：`jlc_version`/`ncv_version`、encode↔decode 字节级往返（129,172→3,757→129,172）、manifest offset 铺满、`block(0)` 切片、坏档案负错误码 + `last_error` 可读、截断归档仍报可用块、NCV2S store→open→rewrap→open 全链、错误钥匙拒绝、**rewrap 后数据区字节不变/旧代钥匙失效**、`rewrap` 只改头区。

### 2.3 J3：Node（dsh 真实实现）↔ Rust 互认

```sh
node scripts/v2/jlc/verify-vectors.mjs
# -> ALL CHECKS PASSED: 23/23
```

关键断言（`staging/verify-report.json`）：

1. `K_g = HKDF-SHA256(root.key, salt=depositId, info="dsh-mesh/vault/v2/K|peer|archiveSha|gen")`：Node `HostedVault.derive` 与 Rust `ncv_derive` **逐字节一致**（且等于 `prepare` 下发的 `key`）。
2. dsh `HostedVault.store` 写的 `node-single.ncv2`：Rust 能解析头（magic/version/gen/kind/variant/priority/objectIdHash/depositId/archiveSha 全字段一致）、用 `K_0` 解出 archive（字节等于原 archive）、解出投影 sidecar（gzip JSON 的 `version/archiveSha/items/dialogItems` 全对）。
3. Rust `rewrap` 把 Node 容器从 gen0→gen1 后：**Node 用 K_1 能解、K_0 被拒**；数据区字节未变。
4. Rust `ncv_store` 写的容器（含/不含投影）：Node `HostedVault.decrypt` 都能解，无投影时 `projection === undefined`（与 Node 读端容错一致）。
5. JLC：dsh napi `encode` 与 Rust 工具 `encode` 输出 **sha256 相同（ad59cc96…）**；napi `decode` 能解 Rust 归档；双方 manifest 的块 id/offset/compressed 全一致（证据：`staging/verify-report.json` 中 `napi (dsh) ...` 三条 PASS；napi 能加载则必跑，加载失败会在报告中记 `napi.ok=false` 并跳过）。
6. 容器二进制内**不含** `assistant`/`"seq"` 等明文标记。

## 3. 父工程应用步骤（lead 提权执行）

前置：`PARENT=$PWD/../jsonl-native-compress`（确认无未提交改动；建议 `git -C "$PARENT" status --short` 留档）。

```sh
# 0) 备份/确认
cd ../jsonl-native-compress && git status --short && git rev-parse HEAD

# 1) J1：修 32 位溢出
patch -p1 --dry-run < <workspace>/docs/daily/20261129/v2/jlc-patch/patch/J1-32bit-decode-limits.patch
patch -p1          < <workspace>/docs/daily/20261129/v2/jlc-patch/patch/J1-32bit-decode-limits.patch

# 2) J2+J3：新增 test/ffi（完整新文件，直接拷贝）
mkdir -p test/ffi
cp -R <workspace>/docs/daily/20261129/v2/jlc-patch/files/test/ffi/. test/ffi/
# 确认 Cargo.lock 也拷入（保持依赖锁定）

# 3) 冒烟
cd test/ffi && cargo test --release --lib        # 5/5
cd ../.. && bash <workspace>/scripts/v2/jlc/build-android.sh   # 默认父工程路径 + 4 ABI

# 4) 建议提交
git add test/rust/src/archive.rs test/ffi && git commit -m "feat(jlc): mobile FFI cdylib + NCV2S container; fix 32-bit DecodeLimits overflow"
```

回滚：

```sh
cd ../jsonl-native-compress
git checkout -- test/rust/src/archive.rs     # 撤 J1
rm -rf test/ffi                              # 撤 J2+J3（若是新增文件）
# 若已提交：git revert <commit>
```

工作区清理（不进父工程、不进 apps）：

```sh
rm -rf docs/daily/20261129/v2/jlc-patch/staging/jniLibs/*/libjlc.so.debug   # 可选：只保留可分发 .so
```

## 4. Flutter / Tauri 接入契约（apps 任务照此取用）

| 端 | 取什么 | 怎么用 |
| --- | --- | --- |
| Flutter | `staging/jniLibs/<abi>/libjlc.so` → `apps/flutter/android/app/src/main/jniLibs/<abi>/` | `DynamicLibrary.open('libjlc.so')`；`jlc_version()` 与 Dart 侧常量比对，不一致拒绝；重活跑 `Isolate.run`；输出 buffer 必须 `jlc_bytes_free`（同 ptr/len） |
| Flutter 构建 | `scripts/v2/jlc/build-android.sh` | 父工程应用后直接跑（默认 `JLC_SOURCE=../jsonl-native-compress`）；`--out` 可指到 apps/flutter 的 jniLibs（仍建议先 staging 再拷贝，避免构建产物混入源码树） |
| Tauri | `test/ffi` 作为 `rlib` 依赖（`jlc = { package = "jlc-ffi", path = "../../../jsonl-native-compress/test/ffi" }`，或 vendored 拷贝） | 直接调 `jlc::ncv::*` / `jlc_core::*`，无需 C ABI；若坚持静态链接可取 `staging/static/<triple>/libjlc.a` |
| 两端共同 | `staging/artifacts.json`、`vectors.json` | CI 校验 APK 内 `.so` 的 sha256 与 staging 一致；启动时用 `jlc_version`/`ncv_version` 校验 |

C ABI 版本串：`jlc_version()` → `0.1.0+jlc1+ncv3`；`ncv_version()` → `NCV2S/3`。**格式/ABI 变更必须同时 bump 这两个串**，手机端启动比对，不同即拒绝使用保险柜（防 dsh 升级容器格式后手机静默写坏容器）。

## 5. 32 位 ABI 修复说明（J1 细节）

```rust
// test/rust/src/archive.rs（原 125-133 行）
#[cfg(target_pointer_width = "64")]
const DEFAULT_MAX_TOTAL_BYTES: usize = 16 * 1024 * 1024 * 1024;
#[cfg(not(target_pointer_width = "64"))]
const DEFAULT_MAX_TOTAL_BYTES: usize = usize::MAX / 2;
impl Default for DecodeLimits { /* max_total_bytes: DEFAULT_MAX_TOTAL_BYTES, 其余不变 */ }
```

- 只改默认值，`DecodeLimits` 可被调用方继续显式覆盖；64 位平台行为**完全不变**。
- 32 位设备物理上装不下 16 GiB 会话，`usize::MAX/2`（≈2 GiB）仍是合理的安全上限。
- 该默认值只是「解压炸弹防护边界」，不是模型文本/请求限制，符合仓库约束。

## 6. 风险与边界

| # | 风险 | 现状/对策 |
| --- | --- | --- |
| 1 | **内存放大**：`jlc_decode` 一次分配完整 JSONL；20 MB 归档解出常 100 MB+，Android LMK 会杀 | 手机端先 `jlc_decode_staged`（对话层先出，`progress phase 0/1`）或 `jlc_decode_partial(max_prio=0)`；单会话阈值建议 64 MB；缓存上限 32–64 MiB；重活在 isolate |
| 2 | **AES-GCM 性能**：RustCrypto 在 ARM 上是软件实现（aes crate 有 ARMv8 指令优化但未开 target-feature） | 20 MB 归档加密/解密量级可接受（预计 300 ms 内，**真机待验证**）；若超标再开 `-C target-feature=+aes,+sha2` 或改用平台 Keystore 包装 |
| 3 | **32 位设备**：现已能编译，但 32 位 usize 内存上限意味着 >2 GiB 归档不可解 | 32 位设备只服务小会话；`DecodeLimits` 可显式下调 |
| 4 | **panic 跨 FFI** | `panic="unwind"` + 每个入口 `catch_unwind` → `-8 ERR_PANIC`；**禁止**在 release profile 改 `panic="abort"` |
| 5 | **内存所有权** | 输出只能 `jlc_bytes_free` 释放（Box<[u8]> 精确 len）；输入指针只借用不保留；已在 `include/jlc.h` 顶部与 README 双处声明 |
| 6 | **跨工程漂移**：dsh 若升级 NCV2S 版本/字段/AAD，手机端容器互不认 | `jlc_version/ncv_version` 启动校验 + `vectors.json` 黄金向量进 CI；dsh 侧改容器须同步 bump 版本串 |
| 7 | **`rewrap` 原地写头**（与 vault2.js 一致，非 rename 原子） | 掉电可能半新半旧头 → 认证失败 → 按既有策略「回退完整 JLC 拉取」；手机端可在私有区存 2048 B 头备份 |
| 8 | **构建产物体积**：`libjlc.so.debug` 与 `libjlc.a` 不应进 APK | `.debug` 仅用于符号化；`static/*.a` 只给 Tauri；APK 只放 strip 后 `.so` |
| 9 | **依赖面**：新增 aes-gcm/hkdf/sha2/base64/serde/zeroize/getrandom（均为 RustCrypto/官方生态，纯 Rust，Android 无系统依赖） | 已 `Cargo.lock` 锁定；无 C 依赖新增（zstd 原有） |
| 10 | **未在真机加载** | 本轮验证到「交叉编译成功 + 符号 + NEEDED + 16 KB 对齐 + host C ABI 冒烟」；`dlopen` + Android 上 encode/decode golden 向量属 P1 首件待验证事项 |

## 7. 待验证（P1 移交清单）

1. Android 真机/模拟器 `dlopen libjlc.so` + `jlc_version()` + 一次 encode/decode（arm64-v8a 优先，其次 x86_64）。
2. 真机 AES-GCM 吞吐（20 MB / 100 MB 归档）与 `jlc_decode_staged` 首屏时间。
3. Flutter `jniLibs` 打包后 APK 内 `.so` sha256 与 `staging/artifacts.json` 一致。
4. Tauri `rlib` 依赖方式在 Android target 下 `cargo build` 通过（不走 C ABI）。
5. `sessions/export/ack`（断点续传）与 `ncv` 的联调（另一任务线）。

## 8. 复现步骤（从零，无需父工程写权限）

```sh
# 1) 造对拍树
rm -rf /tmp/jlc-build && mkdir -p /tmp/jlc-build/test
cp -R ../jsonl-native-compress/test/rust /tmp/jlc-build/test/rust && rm -rf /tmp/jlc-build/test/rust/target
cd /tmp/jlc-build && patch -p1 < <workspace>/docs/.../patch/J1-32bit-decode-limits.patch
cp -R <workspace>/docs/.../files/test/ffi /tmp/jlc-build/test/ffi

# 2) 构建 + 冒烟 + 向量（脚本会自行 source .toolchain/env.sh）
bash <workspace>/scripts/v2/jlc/build-android.sh --source /tmp/jlc-build
python3 <workspace>/scripts/v2/jlc/smoke_cabi.py --lib <workspace>/docs/.../staging/host/libjlc.dylib
node <workspace>/scripts/v2/jlc/verify-vectors.mjs
```

## 9. 文件索引

```
docs/daily/20261129/v2/jlc-patch/
├── README.md                                   # 本文件
├── patch/J1-32bit-decode-limits.patch          # J1 unified diff
├── files/test/ffi/                             # J2+J3 完整新增文件（Cargo.toml/include/src/Cargo.lock）
├── staging/
│   ├── jniLibs/<abi>/libjlc.so[.debug]         # 4 ABI 产物
│   ├── static/<triple>/libjlc.a                # Tauri staticlib
│   ├── host/{libjlc.dylib,jlc-ncv-tool,cabi-smoke-report.json}
│   ├── artifacts.json                          # 机器可读产物清单
│   └── verify-report.json                      # 23/23 跨语言验证
└── vectors/jlc/                                # 黄金向量 + ncv2s 容器 + vectors.json

scripts/v2/jlc/
├── build-android.sh                            # 4 ABI + host 交叉编译（NDK 手写 env，无 cargo-ndk）
├── smoke_cabi.py                               # C ABI 冒烟（ctypes，20 项）
└── verify-vectors.mjs                          # Node↔Rust 互认（23 项）
```
