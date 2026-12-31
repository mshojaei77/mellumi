# Mellumi desktop development

The existing Windows-first host is Tauri 2/Rust with a SolidJS/TypeScript frontend and a Python sidecar. The initial chat workspace exists on main. The release host and bundle still use ReActor identifiers, including productName and app data paths. Do not rename those independently of a tested migration.

## Prerequisites

Use the locked dependencies and the toolchain configured by [CI](../.github/workflows/ci.yml): Python 3.12 for the Windows package, uv, Node 24, pnpm 11.20.0, stable Rust with MSVC, Windows C++ build tools and WebView2. Check [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for the target system.

From the repository root:

```powershell
uv sync --locked --python 3.12 --all-extras
pnpm --dir desktop install --frozen-lockfile
pnpm --dir desktop test
pnpm --dir desktop typecheck
cargo fmt --manifest-path desktop/src-tauri/Cargo.toml --check
cargo test --locked --manifest-path desktop/src-tauri/Cargo.toml
```

## Run the native development host

The Rust development spawn path uses the project Python environment (or REACTOR_PYTHON), REACTOR_CONFIG, and REACTOR_DATA_DIR. Prepare a valid config as described in the [root README](../README.md); use an isolated data path for development and authorized test credentials only.

```powershell
$env:REACTOR_CONFIG = (Resolve-Path .\mellumi.local.yaml).Path
$env:REACTOR_DATA_DIR = Join-Path $env:TEMP "mellumi-dev"
pnpm --dir desktop tauri dev
```

The current frontend displays model readiness and saved conversations; it does not yet provide full model/credential setup or genuine token streaming. A browser-only Vite preview is not a native integration test.

## Build and package (Windows x64)

```powershell
pnpm --dir desktop tauri:build:windows
./scripts/package_windows_artifacts.ps1 -OutputDirectory "$env:TEMP\mellumi-release" -RequireCleanCheckout
```

The existing build wrapper handles NSIS selection. CI uses the checked-in packaged-backend, installer and portable smoke harnesses; consult its exact commands. Preserve artifact manifests and SHA256SUMS. A successful backend smoke test does not prove that the installed app can complete user tasks.

No public release is asserted here. These are source-derived commands and have not been executed during this documentation update.

See [engineering plan](../docs/engineering/PLAN.md), [ledger](../docs/engineering/IMPLEMENTATION_LEDGER.md), [evaluation](../docs/EVALUATION.md) and [security](../SECURITY.md).
