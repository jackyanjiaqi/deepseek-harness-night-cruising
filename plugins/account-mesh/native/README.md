# native / JLC acceleration

## 申请其他平台编译 / Request a platform build

请在申请中注明操作系统及版本、CPU 架构（如 x64 或 arm64）和夜间巡航版版本号。Linux 用户请附上发行版名称及版本。[提交 JLC 编译申请](https://github.com/jackyanjiaqi/deepseek-harness-night-cruising/issues/new?title=JLC%20platform%20build%20request)

Include your OS version, CPU architecture, and Night Cruising version. On Linux, include the distribution and release. [Open a build request](https://github.com/jackyanjiaqi/deepseek-harness-night-cruising/issues/new?title=JLC%20platform%20build%20request)

`jlc-<platform>-<arch>.node` is the napi-rs build of
`jsonl-native-compress/test/bindings/napi`. The controller loads
`@dsh/jlc`, then `native/jlc-<platform>-<arch>.node`; there is no generic
`jlc.node` fallback, so a binary can never be picked up by the wrong host.
Compression is never edition-gated: any host with the matching artifact loads
the peer handle (serve + pull JLC), in standard DSH and Night Cruising alike;
only the local display switch is Night-Cruising-only.

A Node-API addon is machine code: it must be built on the OS and architecture it
runs on. Loading a macOS arm64 `.node` on Windows fails with
`ERR_DLOPEN_FAILED: not a valid Win32 application`. **A macOS artifact cannot
serve Linux either**: the ELF loader rejects a Mach-O file, and the macOS build
also links a build-machine absolute dylib path
(`/Users/.../target/release/build/jlc-napi/.../out/libjlc_napi.dylib`), which
does not exist on a Linux host. Every platform therefore has its own artifact in
this directory, and a host without one reports `peerAvailable:false` while JSONL
transfer keeps working. `scripts/preflight.mjs` rejects a `jlc-linux-*.node`
that is not an ELF build.

## Build for the current host

```sh
cd plugins/account-mesh
pnpm build:native            # or: node scripts/build-native.mjs
```

The script runs `cargo build --release` in the napi crate
(`JSONL_NATIVE_DIR` / `--dir` overrides the location), copies the cdylib to
`native/jlc-<platform>-<arch>.node`, and round-trips a fixture through
`encode` / `decode` / `decodePartial` before it declares success. It needs a
working Rust toolchain and, on Windows, the MSVC C++ build tools.

| Host | Artifact | Target triple | Notes |
| --- | --- | --- | --- |
| macOS arm64 | `jlc-darwin-arm64.node` | `aarch64-apple-darwin` | needs `-undefined dynamic_lookup` (the script adds it); sign/notarize the app bundle |
| macOS x64 | `jlc-darwin-x64.node` | `x86_64-apple-darwin` | same flags |
| Windows x64 | `jlc-win32-x64.node` | `x86_64-pc-windows-msvc` | MSVC toolchain; no cross-build from macOS |
| Linux x64 | `jlc-linux-x64.node` | `x86_64-unknown-linux-gnu` | glibc baseline; musl needs its own build |
| Linux arm64 | `jlc-linux-arm64.node` | `aarch64-unknown-linux-gnu` | |

## Releasing several platforms

Build on each target OS — a matrix, not cross-compilation — and ship every
artifact in the npm tarball; `package.json` already lists `native/` in `files`.

```yaml
strategy:
  matrix:
    include:
      - { os: windows-latest, arch: x64 }
      - { os: macos-latest, arch: arm64 }
      - { os: ubuntu-latest, arch: x64 }
steps:
  - run: node plugins/account-mesh/scripts/build-native.mjs
```

A release must also keep the Rust core (`jsonl-native-compress/test/rust`) and
this binding at the same version, and should replace every platform artifact in
one release rather than mixing generations: an archive produced by an older
binding still decodes, but `manifest` and block offsets must match on both sides
of a transfer.

An alternative layout for sharing JLC between plugins is an `@dsh/jlc` package
with per-platform `optionalDependencies` built by `@napi-rs/cli`, so npm installs
only the matching binary. The loader already tries `@dsh/jlc` first, before
`native/`, so either layout works without touching `src/codec.js`.
