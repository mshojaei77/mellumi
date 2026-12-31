# Mellumi implementation ledger

**Pre-sync snapshot** 2026-12-31 · `feat/reactor-desktop-m1` at `f068a7c` · the Mellumi GitHub repository is `mshojaei77/mellumi`; draft PR [#10](https://github.com/mshojaei77/mellumi/pull/10) is open and unmerged. The application checkpoint is `bffa733`; later commits update this ledger and acceptance evidence.

Follow [AGENTS.md](../../AGENTS.md) for execution and [PLAN.md](PLAN.md) for scope, contracts and [release gates](PLAN.md#release-gates). This is the single progress record. Update affected rows after each coherent change with revision, checks, evidence level, remaining work and dependencies. Keep secrets and private payloads out of evidence.

**Release state** — At application checkpoint `bffa733`, the locked offline suite passed (**434** Python tests); Ruff format/check, mypy (**51** files), desktop tests (**43**), typecheck/build, Rust format/check and **6** tests passed. `pnpm audit` found no known vulnerabilities. Native E2E passed **4/4** groups against both the release executable and a temporary NSIS installation. Version metadata aligns to **2.0.0** in `tauri.conf.json`, Cargo, `desktop/package.json` and Cargo.lock at `e6a01d6`; local desktop tests (43), typecheck, Vite build, Rust format check, locked Cargo check and 6 locked Rust tests passed. GitHub CI run [`53016291225`](https://github.com/mshojaei77/mellumi/actions/runs/53016291225) passed on source head `aa9f703`, including the Python 3.11/3.12/3.13 matrix, Docker build, Windows x64 installer/portable build, installed-backend smoke and portable backend smoke. Its downloaded artifact manifest matches PR merge ref `591521c6fef28687becfb8859bf789f3707e6554`; the clean-checkout record, `2.0.0` version, two package hashes and three `SHA256SUMS` entries were verified. The artifacts are unsigned. PyInstaller emitted non-fatal optional `fastmcp` and `pycparser` warnings in the local build. See [ACCEPTANCE_REPORT.md](ACCEPTANCE_REPORT.md), [acceptance-results.json](acceptance-results.json) and [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md). No S01–S12 scenario has full end-to-end evidence. Upgrade/data-preservation, screen-reader/contrast review, installed vault round-trip, live-provider validation and code signing remain outstanding. The user chose to skip live tests; no provider calls were made and those scenarios remain blocked. No release tag or public release exists.

- **Latest pre-sync CI:** Run [`53019275830`](https://github.com/mshojaei77/mellumi/actions/runs/53019275830) passed all five jobs at PR head `f068a7c` (Python 3.11/3.12/3.13, Docker, and Windows package/backend smoke). This was before integrating the newer `main`; no provider calls were made.

### Current desktop consumer MVP — 2026-12-27

- **Implementation:** `7b5539a` (`feat: add persistent desktop workspaces`) adds conversation lifecycle and OS-vault credential storage. `963e73b` and `f5d79f1` add the continuous scheduler and wire it to backend startup/shutdown. `37e5cf5` and `9603ab9` add validated task creation, schedule kinds, approval/rejection/cancellation and result display. `96975a4` and `f0c58ba` add pause/resume/retry/history IPC and UI controls, including side-effect confirmation for non-idempotent recovery.
- **Offline quality evidence:** `uv run --locked --all-extras pytest -m "not network" -q --tb=short` — **373 passed** at the prior snapshot. Current focused Python task/desktop run: **57 passed**. Scoped Ruff check and format checks pass for the eight changed Python/test/smoke files; the full-repository Ruff check had reported findings in scheduler files at that earlier snapshot (`benchmarks/bench_task_scheduler.py`, `src/reactmcp/personal/tasks.py`, `tests/test_personal_tasks.py`). Earlier mypy covered **51** source files; current changed-task mypy passes. The prior desktop check had 6 frontend tests; current frontend tests: **12 passed**, with typecheck and Vite production build passing.
- **Windows packaging evidence:** Tauri release build completed for `x86_64-pc-windows-msvc`. The bundled-backend smoke, Unicode-path per-user NSIS install/backend/uninstall smoke, and portable ZIP layout/backend smoke pass; all include `provider.status` and report the OS credential store available. The final artifact manifest hashes match. Validation artifacts are in ignored `build/desktop-mvp-7b5539a-2026-12-27/`; manifest revision is `7b5539ae46ef781b290a2a5c661ce24b2811f478`, `working_tree_clean: false`, `signed: false`.
- **Limits:** These package smokes do not launch or exercise the native UI or prove an actual keyring credential round-trip in the installed app. No provider request was made. Do not make live calls until the user confirms credential rotation and spend headroom below US$5. Do not push or publish without authorization.

### Provider-profile onboarding — 2026-12-29

- **Implementation:** `6aa51fa` adds provider/model/endpoint and per-run budget setup in Settings, including first-run setup without a YAML file. Profiles are persisted in the existing app-settings store; credentials remain in the OS vault under the configured environment-name reference. The runtime applies profile changes to new turns and scheduled work, preserves the existing model capability settings, rejects changes during active execution, and caps the effective budget at the lower configured/profile limit.
- **Offline evidence:** `uv run --locked --all-extras pytest -m "not network" -q --tb=short` — **393 passed**. Full Ruff check and format check pass; mypy passes for **51 source files**. `pnpm --dir desktop typecheck`, **12 frontend tests**, and production build pass. `git diff --check` passes.
- **Limits:** These checks do not exercise a native Tauri window, a real OS-vault round-trip in the installed app, or a live provider request. Live validation remains blocked until credential rotation is confirmed and spend headroom below US$5 is known. The existing Windows artifacts predate this change and must be rebuilt. No push or publication occurred.

### Approval persistence foundation — 2026-12-29

- **Implementation:** `6094a2b` adds schema-v3 SQLite records for owner-bound approval IDs, run IDs, operation fingerprints, policy revisions, bounded preview JSON, state and expiry timestamps. Resolution is transactional and one-time; mismatched owners cannot resolve a request, and expired or restart-abandoned pending records transition to `expired`.
- **Offline evidence:** `uv run --locked --all-extras pytest tests/test_personal_storage.py -q --tb=short` — **12 passed**. Scoped Ruff check/format and mypy pass; `git diff --check` passes.
- **Follow-up:** Runtime and desktop wiring were completed in the operation-bound approval flow below.

### Operation-bound desktop approval flow — 2026-12-29

- **Implementation:** `deef386` carries the active execution ID and approval handler through chat/runtime into `ToolInvoker`; fingerprints bind the run, tool identity and metadata, exact arguments, estimated cost, and policy revision. Preview redaction covers configured and common credential fields while the original arguments remain unchanged for dispatch. `106dda2` connects durable pending records to the runtime future, makes Allow once/Deny one-time and bound to the operation, and expires unanswered requests. Cancellation denies pending approvals. `5575f54` adds the desktop approval review dialog and validates approval events and response identities.
- **Offline evidence:** Full Python suite `uv run --locked --all-extras pytest -q --tb=short` — **404 passed**. Full Ruff check and format check pass; mypy passes for **51 source files**. Desktop `pnpm typecheck`, **13 tests**, and production build pass. Focused regressions cover operation binding, secret-redacted previews, allow, deny, duplicate response rejection, timeout expiry and cancellation without dispatch. `git diff --check` passes.
- **Limits:** These are offline backend/IPC and frontend checks; no native Tauri window or installed-app approval scenario was exercised. Approval expiry on application restart remains storage-level coverage, not an installed-app test. M4 stays partial; S09/S11 and full activity/trace acceptance are not established.

### Desktop MCP connection runtime and IPC — 2026-12-29

- **Implementation:** `66345f1` adds validated desktop connect/test IPC and redacted health; new connections are saved disabled and executable MCP servers require explicit trust. `2204f67` registers enabled connections in foreground and scheduled agent runs, restores them on startup, and rejects configuration-name conflicts or changes during active work. `6680e26` requires a successful explicit test before enabling, serializes test/connection changes against active work, and adds disconnect IPC that unloads an enabled connection from the idle runtime. `0279301` exposes create, test, enable/disable and disconnect in the Integrations UI; it displays health, safe test errors and a bounded tool summary. HTTP credentials are entered as environment-variable references only.
- **Offline evidence:** `uv run --locked --all-extras pytest -m "not network" -q --tb=short` — **414 passed**. Full Ruff check and format check pass; mypy passes for **51 source files**. Desktop `pnpm test` — **19 passed**; typecheck and production build pass. Focused desktop integration tests exercise a real local stdio MCP server through connect, test, enable, disable and disconnect, plus runtime discovery, restart restore, conflict rejection, secret redaction, trust and active-run guards. Frontend form tests cover reviewed trust, separate executable arguments and HTTP environment-variable references. A temporary local browser preview checked the layout with sample data only; it did not exercise the native app or backend workflow.
- **Limits and next:** Native Tauri UI-to-Rust-to-backend interaction remains unverified. No provider request was made. Live provider acceptance remains blocked on confirmed credential rotation and spend headroom below US$5. The latest local package/backend smokes are recorded below; no push or publication occurred.

### Conversation-first shell and Goals — 2026-12-29

- **Implementation:** The desktop now uses a collapsible sidebar for Chat, Feed, Ideas, Goals, Library and Settings, with separate searchable side chats and one protected canonical main conversation. The assistant status popover surfaces current-session activity, saved task actions and pending approvals. First-run onboarding offers online or local-model setup without silently selecting a provider or making a request. Feed is derived from persisted task state; Ideas reflect enabled capabilities; Library explicitly reports that safe artifact storage is unavailable. Goals have schema-v4 persistence, validated create/update/list/delete and links to existing conversations/tasks, with status controls in the consumer UI.
- **Offline evidence:** `uv run --locked --all-extras pytest -m "not network" -q --tb=short` — **425 passed**. Full Ruff check/format and mypy pass; **51 source files** type-checked. Desktop `pnpm --dir desktop typecheck`, **23 tests**, and production Vite build pass. Rust `cargo fmt --check` and **6** Tauri unit tests pass. The native E2E runner was updated to exercise current onboarding, workspaces, Goals over native IPC, side chats, appearance and responsive layouts.
- **Native evidence:** `scripts/test_native_desktop.ps1` passed **4/4** groups against the release executable and again against the executable installed from the new NSIS package. The isolated installed-app flow uninstalled afterward. Screenshots cover onboarding, consumer surfaces, side chats, light/dark theme checks, and 800×600, 1280×800 and 320×700 viewports; latest release-executable evidence is under `build/native-e2e/20261229-235206976-a51acdf5/`, and latest installed-app evidence is under `build/native-installed/00d9eabbaad146a2bf1728b1cc5a3146/`. Goal create/link/pause/resume and side-chat create/rename/search were exercised through native IPC.
- **Windows artifacts:** `build/desktop-conversation-first-2026-12-29/` contains the new NSIS installer and portable ZIP. Installer install/backend hello-health/provider-status/uninstall and portable layout/backend hello-health/provider-status smokes passed. All three SHA-256 entries were recomputed and matched. The manifest records a dirty working tree and `signed: false`; these are local validation artifacts, not publish-ready release evidence.
- **Limits and next:** No provider request was made; live testing remains gated on confirmed credential rotation and spend headroom. There is still no safe artifact registry, no full S01–S12 acceptance, no clean-checkout Windows CI, and no signed release. Keep Library explicitly unavailable.

### Avatar-first shell and local Library — 2026-12-30

- **Implementation:** The sidebar brand and assistant status control render the bundled multi-state Softfold SVG; Velvet is the user-approved production finish, and accessible naming uses the assistant name rather than the internal character-design name. The local UI also adds a standalone onboarding flow. Settings are reorganized into always-visible cards, and local provider selection stays explicit. The chat timeline follows new output only while the reader remains near the end. Heuristic tool/source classifications were removed where the runtime does not emit corresponding structured evidence. SQLite schema-v5 now stores bounded Markdown artifacts; typed desktop IPC validates and exposes list/get/create/update/delete, and exports include saved artifacts. The Library has local create/edit/delete controls instead of claiming storage is unavailable.
- **Offline evidence:** `uv run --locked --all-extras pytest -m "not network" -q --tb=short` — **433 passed**. Full-repository Ruff check and format check pass; mypy passes for **51 source files**. Desktop TypeScript typecheck, **43 frontend tests**, and production Vite build pass. Rust format check and **6 unit tests** pass. Native E2E source syntax and PowerShell harness syntax checks pass.
- **Native evidence:** `scripts/test_native_desktop.ps1` passed **4/4** groups against the current release executable and verified the unique `profile/webview2` directory for run `build/native-e2e/20261230-142348954-fb5d3a0b/`. A prior plain Cargo build used Tauri’s `devUrl` and failed with `ERR_CONNECTION_REFUSED`; it was not treated as an app or isolation failure. The harness passes the profile path to Tauri’s explicit `WebviewWindowBuilder::data_directory` API, while normal startup keeps its existing path.
- **Dependency review:** Removed a local Windows process monkeypatch after inspecting the locked MCP **2.4.0** source: its stdio helper already applies `CREATE_NO_WINDOW` while preserving its Job Object lifecycle. The added test only verified the removed wrapper, so it was removed as well.
- **Windows package smoke:** `pnpm --dir desktop tauri:build:windows` rebuilt the current frontend, bundled Python backend, release executable and NSIS installer. PyInstaller emitted its known optional `langchain.mcp`/`fastmcp` collection warning. Packaging initially found both the stale ReActor installer and the new Mellumi installer; `scripts/package_windows_artifacts.ps1` now selects the exact product/version from `tauri.conf.json`. Current local artifacts are in `build/mellumi-final-local-smoke-2026-12-30/`. After Velvet integration, NSIS install, bundled-backend hello/health/provider-status, uninstall, portable ZIP layout/backend smoke, manifest artifact hashes and `SHA256SUMS` all passed. The manifest correctly records `working_tree_clean: false` and `signed: false`.
- **Limits:** No provider request was made. Live provider validation remains gated on confirmed credential rotation and known spend headroom below US$5. Current installed-app flows, upgrade/data-preservation, clean-runner Windows CI, screen-reader/contrast review, and S01–S12 remain outstanding. No push or publication occurred.

### Local Windows package and smoke — 2026-12-29

- **Build:** `pnpm --dir desktop tauri:build:windows` succeeded from clean revision `b06fd7b398f69bc6bae7dd614a28762887ff8ed3`. Vite, the bundled Python backend and the Tauri x64 NSIS release completed. PyInstaller reported a non-fatal optional `langchain.mcp` collection warning because `fastmcp` is absent.
- **Artifacts:** `build/desktop-mcp-ui-b06fd7b-2026-12-29/` contains the NSIS installer, portable ZIP, `release-manifest.json` and `SHA256SUMS`. The manifest records the exact revision, a clean working tree and `signed: false`. All three checksum entries were recomputed and matched.
- **Smoke evidence:** `scripts/smoke_nsis_installer.ps1` passed per-user install, installed backend `system.hello`/`system.health`, OS credential-store availability in `provider.status`, and uninstall. `scripts/smoke_portable_zip.ps1` passed archive layout and the same bundled-backend hello/health/provider-status checks. Both exercised Unicode temporary paths.
- **Limits:** These are local developer-host package and backend checks. They do not prove native window launch or UI-to-backend interaction, real OS-vault credential round-trip, upgrade migration or user-data preservation. No provider request, push or publication occurred.

### Background task scheduler core — 2026-12-27

- **Implementation:** `963e73b` (`feat(tasks): run due work in continuous scheduler`) preserves finite `run_once()` and adds a continuous worker pool, in-process submission wakeups, periodic SQLite reconciliation, global/provider concurrency limits, aged-priority ordering, isolated worker failures, retries at their durable due time, and explicit interruption on shutdown. Existing task rows remain authoritative; ambiguous work is not replayed automatically.
- **Verification:** `uv run --locked --all-extras pytest tests/test_personal_tasks.py -q --tb=short` — **23 passed**. Scoped Ruff check/format and source mypy pass for the scheduler, tests and benchmark.
- **Benchmark smoke:** `uv run --locked --extra agent python benchmarks/bench_task_scheduler.py --iterations 1 --warmups 0 --concurrency 1 2` completed with zero failed or duplicate tasks. This is a one-iteration functional smoke, not a performance conclusion.
- **Remaining:** `f5d79f1` starts the engine with the workspace, uses the shared agent runner, propagates cancellation to the active call, and interrupts running work on restart rather than replaying it. Task create/approve/reject/cancel and current result display are now wired. Native app verification, recurrence/restart acceptance, actual notifications and S08 remain.

### Desktop task scheduling and review — 2026-12-27

- **Implementation:** `37e5cf5` registers strict create/approve/reject IPC for one-time, interval, daily and weekly schedules. `96975a4` adds pause/resume/retry/history IPC, latest-event retrieval and explicit side-effect consent on retry. `9603ab9` adds the local-time schedule form and review/result UI; `f0c58ba` adds lifecycle/history controls and non-idempotent recovery confirmation.
- **Verification:** `uv run --locked --all-extras pytest tests/test_desktop_protocol.py tests/test_personal_tasks.py -q --tb=short` — **57 passed**. `pnpm --dir desktop test` — **12 passed**; `pnpm --dir desktop typecheck` and `pnpm --dir desktop build` pass.
- **Limits and remaining:** Backend tests cover one-time execution, recurrence schedule creation, validation, approvals, retry consent and history ordering. The frontend has not been exercised through a native Tauri window; actual notifications and restart/recurrence acceptance remain.

### Mochi character concept gate - 2026-12-30

- **Implementation:** Added `desktop/design/mochi/CHARACTER_GUIDE.md` and three separately constructed, editable SVG proposals: Softfold, Bellflower and Kitefold. The local comparison sheet places each at 240, 112, 64 and 32 px on light, warm-neutral and dark surfaces. The artwork and review page use no external assets or network resources.
- **Rendered evidence:** `node desktop/design/mochi/render-comparison.mjs` used local Chrome and wrote `desktop/design/mochi/comparison-sheet.png` at 1600x1576. The renderer verified 36 loaded SVG instances, exact rendered dimensions for all four sizes, and no browser errors. The resulting sheet was visually inspected.
- **Gate and limits:** The user approved Softfold for production refinement after reviewing this sheet. This concept preview does not exercise native Tauri; the previously recorded WebView2 isolation issue remains unresolved.

### Mochi Softfold refinement and development studio - 2026-12-30

- **Implementation:** Replaced the provisional multi-character mascot with one layered Softfold SVG rig and added three finishes—Velvet, Plush and Minimal—without changing the folded-cushion silhouette. State-specific face/pose treatments use the existing `AvatarState`; working shows an animated laptop/typing hands, reading shows an open book/page movement, and idle breathes/blinks. Comparison-only expression/refinement instances are static. Generic UI errors no longer impersonate assistant failures. Production motion respects the app-wide `prefers-reduced-motion` rule; the local studio also has its own reduced-motion control.
- **Development studio:** `desktop/mochi-studio.html` runs only through the Vite development server; the production build emitted only `index.html` and did not include the studio. The studio previews all nine presence states, all four sizes, and the light, warm-neutral and dark surfaces. It includes variant and state comparison, enlarged artwork, replay, slow motion and the complete idle → thinking → working → success → idle sequence. No provider or external-resource calls are made.
- **Rendered evidence:** Local Chrome renders the material comparison at `desktop/design/mochi/refinement-comparison.png`, the nine-pose sheet at `desktop/design/mochi/expression-sheet.png`, and the studio at `desktop/design/mochi/studio-preview.png`. `node desktop/design/mochi/verify-studio.mjs` checked distinct variant palettes, exact rendered sizes, prop visibility, state-specific pose changes, static comparison poses, both reduced-motion modes, complete sequence state order/final idle, no viewBox clipping, 320 px layout, zero remote requests and zero browser errors. `node desktop/design/mochi/render-motion.mjs` captured **69** production-component frames, including a two-eye blink and 18 frames of the full sequence; `desktop/design/mochi/motion/capture-manifest.json` records the state order.
- **Verification:** `pnpm --dir desktop test` — **43 passed**; `pnpm --dir desktop typecheck` and `pnpm --dir desktop build` pass. The Vite production output lists only `index.html` and production assets, not the studio. Both browser scripts passed against local Chrome.
- **Limits and Git state:** At this refinement checkpoint, the production finish was still awaiting user selection; Velvet approval and production integration are recorded in the later entry below. Native Tauri/WebView2 verification was still blocked at this checkpoint and was subsequently verified. No provider request was made. The broad local change set remains uncommitted; staging was not changed.

### Native test dependency and executable refresh — 2026-12-30

- **Implementation:** Replaced the native E2E test’s WebdriverIO dependency with Selenium WebDriver **4.34.0**, using Tauri’s documented direct-driver setup and the standard WebDriver commands already exercised by this suite. Pinned transitive `parse5` to patched **8.1.1** in `desktop/pnpm-workspace.yaml`. The harness now selects a per-run WebView2 UDF through the Tauri window builder rather than relying on `WEBVIEW2_USER_DATA_FOLDER`; startup failures retain a screenshot and bounded page diagnostics.
- **Offline evidence:** `pnpm --dir desktop install --frozen-lockfile --ignore-scripts` succeeds; `pnpm --dir desktop audit` reports no known vulnerabilities; desktop tests pass **43/43**; TypeScript typecheck and Vite production build pass; `node --check desktop/tests/native-app.e2e.mjs` and the Selenium import smoke pass.
- **Native evidence:** The current release executable was rebuilt with Tauri’s `custom-protocol` feature. `scripts/test_native_desktop.ps1` passed **4/4** groups and verified the run-specific profile directory. A plain `cargo build --release` was diagnostic-only and failed because it used the stopped Vite `devUrl`; the failure screenshot recorded `ERR_CONNECTION_REFUSED`. No native package or installed-app smoke is claimed.
- **Next:** Finish reviewing the broad local diff and ledger facts, then commit only reviewed task-owned changes. Do not push or rename the remote repository until the local change set and release gates are settled.

### Softfold Velvet production integration — 2026-12-30

- **Decision and implementation:** The user selected Velvet for production. The production sidebar brand and assistant status control now render the existing state-driven SVG; the character’s accessible label uses the assistant name, not “Softfold.” The character guide records Velvet as approved and keeps Plush and Minimal as comparison studies.
- **Regression evidence:** The native E2E onboarding flow first failed because the production shell rendered no Softfold SVG. After integration, the current release executable passed `scripts/test_native_desktop.ps1` **4/4** groups at `build/native-e2e/20261230-140707724-3ac127cd/`, including finish, state binding and accessible-name assertions.
- **Frontend evidence:** `pnpm --dir desktop test` — **43 passed**; `pnpm --dir desktop typecheck` and `pnpm --dir desktop build` pass. The release executable rebuilt with `cargo build --release --locked --features tauri/custom-protocol --manifest-path desktop/src-tauri/Cargo.toml`.
- **Windows package evidence:** After this integration, `pnpm --dir desktop tauri:build:windows` produced current unsigned, dirty-checkout artifacts under `build/mellumi-final-local-smoke-2026-12-30/`. NSIS install/backend/uninstall, portable layout/backend smoke and artifact checksums passed. This does not establish installed-app UI or upgrade/data-preservation behavior.
- **Limits:** No provider request was made. Installed-app UI, upgrade/data-preservation, clean-runner CI, screen-reader/contrast review and S01–S12 remain outstanding.

## Documentation update — Mellumi public identity

The public repository is now mellumi. A documentation-only refresh against main revision `9623d87` retains the historical engineering checkpoints below, adds a public roadmap and clarifies the initial desktop implementation, old runtime identifiers and release limits. The existing MIT license is preserved. No new runtime tests, live calls, native UI or installer acceptance were performed. Historical branch-specific blockers and results below are evidence from their original sessions, not current re-verification. Follow the current branch and actual evidence for subsequent work.

## Main sync — 2027-01-01

- Integrated `origin/main` at `9241f3c` into the release-candidate branch as `1102300`. Resolved documentation overlaps in `AGENTS.md`, `CHANGELOG.md` and `README.md`; retained the approved tagline, compatibility contracts, MIT/sponsorship content and the newer public roadmap, contribution, security and evaluation documents.
- `git diff --cached --check` and the relative-link check across 12 changed Markdown files (**72 links**) passed. CI run [`53046074866`](https://github.com/mshojaei77/mellumi/actions/runs/53046074866) passed all five jobs plus GitGuardian at `1102300`, including the Python 3.11/3.12/3.13 matrix, Docker build, and Windows package/backend smoke. The CI run does not establish native UI acceptance or any S01–S12 scenario; its artifact hashes were not independently downloaded and reverified. No provider request, artifact publication, release tag or public release was made. The user authorized merging without a release; remaining acceptance blockers are unchanged.

## PR #10 merge — 2027-01-01

- Merged PR #10 to `main` at `c5a6300bb1e2a79f49d3540edc3a4d3a4ac25c46` after the final PR head passed all five CI jobs plus GitGuardian in run `53047658051`. The merge followed explicit user authorization and created no tag or release.
- Post-merge `main` CI run [`53049184632`](https://github.com/mshojaei77/mellumi/actions/runs/53049184632) completed successfully at the merge commit: all five workflow jobs passed, covering Python 3.11/3.12/3.13, Docker build, and Windows installer/portable packaging plus installed and portable backend smoke tests. This push run had no GitGuardian job. GitHub emitted a non-failing Node.js 20 deprecation warning for `actions/checkout@v4` and `astral-sh/setup-uv@v5`.
- The merged product remains **not publish-ready**: no S01–S12 scenario has full evidence; live-provider tests were skipped by user decision; upgrade/data preservation, accessibility, installed vault round-trip, signing and final artifact verification remain outstanding. No provider calls were made.

## Phase 0 — Establish the real state

| Check | Status | Evidence |
|---|---|---|
| Read `AGENTS.md`, the brief, `PLAN.md` and this ledger | DONE | Read in the requested precedence order. The brief governs where it differs from PLAN. |
| Preserve and checkpoint unfinished desktop and streaming work | DONE | The initial checkout was `feat/reactor-desktop-m1`, with `1217b42` in its ancestry and 23 unstaged desktop/streaming files. Committed them as `9b9bd3b` (`wip: checkpoint desktop startup and streaming work`). No reset, clean or push occurred. |
| Scan ignored credentials, current WIP and Git history | DONE | `.env` matches `.gitignore:16`, is not tracked, and has no exact-path history entry. A local no-value-output pattern scan found zero current WIP matches. Reachable-history matches were confined to an old test fixture/assertion and an Exa documentation example; no confirmed credential was identified. Gitleaks was not installed in this session, so this is not a substitute for a fresh Gitleaks release scan. During baseline pytest, an assertion diff printed the value resolved from `AI_API_KEY`; it was not copied to files or repeated here. **User action: rotate `AI_API_KEY` before live testing.** |
| Record Windows build toolchain | DONE | Windows x64; uv `0.5.31`; system Python `3.11.0`; project Python `3.12.13`; Node `24.18.0`; pnpm `11.20.0`; Rust/Cargo `1.100.1`; rustfmt `1.11.0-stable`; stable `x86_64-pc-windows-msvc`; VS 2022 Build Tools `17.14.0`, MSVC `14.44.35207`; WebView2 runtime `159.0.4402.78`. |
| Exclude the Python WebView alternative from release inputs | DONE | The earlier checkpoint removed the unused `pywebview` extra and lock entries. Current searches found no PyWebView source import or dependency reference. Tauri remains the only desktop host. |
| Check `.env` names against application configuration | DONE | The prior inventory records provider mapping gaps: the AI profile resolver exists in current source; Jina and OpenRouter Decisions still need integrated paths. Values were not inspected in this session. Recheck names/presence only before live validation. |
| Add Section 4 standing rules to `AGENTS.md` | DONE | Updated this session with the requested secret-handling, no-stub, test-integrity, official-documentation, configured-model, local-authority, retry, fallback, compatibility, and ledger rules. |
| Record full quality-gate baseline | DONE | Full-code results are recorded below. Initial Python test failures were actionable and preserved. |

### M2/M3 streaming-chat baseline (before the workspace MVP)

- The release-validation manifest records source base `fb81906` and marks the working tree dirty; the code, tests and ledger are committed together for this snapshot.
- The existing Tauri/SolidJS workspace now renders ordered public-text deltas from the LangGraph `astream` path, handles sequence gaps by waiting for persisted history, and keeps the final reply authoritative. Reasoning and tool-call chunks are filtered.
- Chat sends use a longer RPC deadline than the agent run limit; timeout requests trigger cancellation. User turns are committed before inference, failures and interruptions retain status and any partial assistant text, and startup marks abandoned in-progress turns interrupted.
- Provider readiness distinguishes a missing agent runtime from missing configuration or credentials. Chat errors map to safe connection, credential, rate-limit, timeout, model, budget and execution-limit messages.
- Current offline evidence: Python **373 passed**; scoped Ruff format/check and mypy pass; frontend typecheck, **6 tests** and production build pass. Rust format and **5 tests** passed in the prior host validation; no Rust source changed in this slice.
- The Windows x64 release build from `7b5539a` succeeded. The bundled backend, per-user NSIS install/backend/uninstall, and portable ZIP/backend smokes pass; release-manifest checksums pass. The artifacts record `working_tree_clean: false` because scheduler WIP is preserved and are unsigned.
- **Not verified:** no native Tauri window or real frontend-to-Rust-to-backend interaction was exercised. Browse remains paired-offline. No live provider request was made in this validation. These checks do not establish S01 or any installed-app scenario.

### Baseline quality gates

Results were first run against WIP checkpoint `9b9bd3b`, before test isolation from the ignored developer `.env`. After the isolated test changes, the full offline suite passed; this does not verify a desktop workflow.

| Gate | Baseline result | Cause / scope |
|---|---|---|
| `uv run --all-extras ruff format --check .` | PASS | 93 files already formatted. |
| `uv run --all-extras ruff check .` | PASS | No diagnostics. |
| `uv run --all-extras mypy` | PASS | 50 source files, no issues. |
| `uv run --all-extras pytest -m "not network"` | PASS after test isolation | Initial checkpoint: 322 passed, 3 failed because previously loaded `AI_PROVIDER` from the ignored developer `.env` overrode explicit test profiles. The assertion output also exposed the resolved key; rotate `AI_API_KEY`. Tests now set an empty `AI_PROVIDER` for profile-isolation cases. Focused tests: 5 passed; full offline suite: 325 passed in 34.66 s (`--tb=no`). |
| `pnpm --dir desktop build` | PASS | Vite built the current starter page only; no consumer feature or UI-to-backend integration was exercised. |
| `cargo fmt --manifest-path desktop/src-tauri/Cargo.toml --check` | PASS | No formatting changes. |
| `cargo check --manifest-path desktop/src-tauri/Cargo.toml` | PASS | Debug host compile succeeded on this developer Windows machine. |
| `cargo test --manifest-path desktop/src-tauri/Cargo.toml` | PASS | 2 Rust unit tests passed; no native UI or installed workflow was exercised. |

### Current implementation evidence

- The production streaming path uses LangGraph `astream` with `messages` and `updates`; the runtime observer forwards only public text blocks. Tool-call chunks and non-text content are excluded. Offline runtime tests cover delta delivery, cancellation and timeout outcomes; no provider was called during this validation.
- `ChatService` records user turns before inference, persists completed/failed/interrupted status and partial assistant output, and preserves message provenance. Backend startup recovers stale in-progress turns as interrupted. Frontend delta decoding checks execution/conversation IDs, size and sequence; a gap stops live appending until durable history is reloaded.
- Provider status now detects the complete installed agent dependency set without importing it during health checks, advertises stream support only when the runner and configured model allow it, and exposes safe provider errors. A regression found the runtime deadline string (`Run timed out after …`) was not classified; the mapper now handles it without returning the deadline or raw provider details.
- Current gates: `uv run --locked --all-extras pytest -m "not network" -q --tb=short` — **373 passed**; scoped Ruff format/check and mypy pass; desktop typecheck, **6** Node tests and Vite production build pass.
- The Tauri Windows build from `7b5539a` succeeded, producing `ReActor_0.1.0_x64-setup.exe` (35.15 MiB). The bundled-backend smoke, Unicode-path per-user install/health/uninstall smoke, and portable ZIP layout/backend smoke pass and report OS credential-store availability. The checksummed manifest is in `build/desktop-mvp-7b5539a-2026-12-27/`; it says `working_tree_clean: false` and `signed: false`, so this is local validation output, not a publishable release.
- PyInstaller still reports a non-fatal optional `langchain.mcp` collection warning because `fastmcp` is absent. It does not fail the build; the runtime does not use this optional integration.

### Performance optimization slice — task-affine MCP session reuse

- Implementation and tests are committed as `c1a0ef9` (`perf: reuse MCP sessions across agent runs`); the commit remains local and unpushed.
- `AgentRuntime` now owns an app-scoped `MCPServerSessionPool`. A dedicated asyncio actor owns each live MCP transport; per-run managers receive leases, preserving per-execution tool policy, cost accounting, retry classification, and cancellation. The actor closes or reconnects its transport after protocol/connection failures and on application shutdown.
- Pool entries expire after 15 idle minutes and are invalidated by server name, full transport config, trust changes, and credential/environment changes. Fingerprints are process-keyed HMACs; credential values are not logged or persisted. Stdio fingerprints include inherited process environment because the MCP SDK supplies that environment to the subprocess.
- Tool schemas/annotations are fetched on every execution rather than served from a cross-run registry cache. Fresh annotations feed authorization and risk handling; MCP tool annotations are untrusted unless the local server config trusts that server. This intentionally trades one `tools/list` request for freshness until a notification-backed invalidation contract is implemented.
- `MCP_RELEASED` distinguishes a per-run lease release from closing the app-scoped transport. `Backend.aclose()` now closes runner resources after cancelling and joining active executions, including after the synchronous shutdown path has already closed stores.
- Local stdio benchmark: `uv run --locked --extra agent python benchmarks/bench_mcp_session_reuse.py --iterations 4`. Four fresh-session turns had a **767.187 ms** median; pooled turns measured **785.541 ms cold** and **4.915 ms warm median** (three warm samples). The pool reported one session creation and three reuses. This is a local MCP transport benchmark, not an end-to-end model or remote-provider latency claim.
- Offline evidence: `uv run --locked --all-extras pytest -m "not network" -q` — **350 passed**; Ruff format/check and source mypy pass. No live provider request or native window was exercised.
- Official MCP tools specification (`2025-11-25`) and installed Python SDK **2.4.0** source were checked for tool-list notifications and session request behavior. Context7 lookup was unavailable due an invalid API-key response; official site and local installed source were used instead.

### Decision log

| Decision | Rationale and consequence |
|---|---|
| Retain Tauri 2/Rust/SolidJS as the only release host | Fixed by the brief. No Python WebView host or dependency remains. |
| Preserve the v1 JSON-lines IPC and implement the negotiated v2 contract from PLAN M3 | Existing test consumers use v1. A breaking reinterpretation would violate compatibility. |
| Bundle the backend with PyInstaller one-folder mode | The selected Python 3.12 Windows x64 runtime can be included with required modules in a resource directory. One-folder mode avoids one-file extraction and is easier to inspect when a packaged dependency is missing. |
| Let Tauri select its verified NSIS toolchain during Windows builds | A w64devkit `makensis.exe` on PATH lacked the required Unicode zlib stub. The checked-in Windows build wrapper removes NSIS compiler directories only for the build process so the Tauri CLI can use its verified tool download; other build tools remain available. |
| Preserve the two prior commits and checkpoint the WIP | Branch history remains intact. `869c06e` is not a functional or release claim. |
| Require approval before remote publication | BUILD_BRIEF §11 required user approval before the first feature-branch push. The user authorized the repository rename and release work; the repository is now `mshojaei77/mellumi`, and the branch was pushed through `52c6545`. At this historical checkpoint, draft PR #10 was open. No release tag or public release exists. |

### Blockers and live-test spend

- **Remote clean-runner package evidence for 2.0.0** passes in GitHub CI run `53016291225` on PR #10. The user chose to skip live-provider testing; S01–S12 acceptance and native UI E2E in CI remain unestablished. PR #10 was later merged to `main` without a release; no release tag or public release exists.
- MSVC and WebView2 are installed locally. At `bffa733`, the release executable and a temporary NSIS-installed app both pass the isolated native E2E suite on this developer host. GitHub CI verifies clean-runner install and backend smokes, but not native UI E2E.
- The earlier direct OpenRouter probes returned provider-reported costs totaling `$0.00004142` across completion, streaming and tool-request calls. The successful Decisions request reported `$0`. Exa, Firecrawl and Jina did not return cost metadata. Therefore total cross-provider spend and remaining headroom under the `$5` cap are **unknown**. Do not claim a precise remaining balance until account usage or billing evidence is available. The probe summary is the ignored development artifact `build/providers.json`; it is not release evidence. No live provider call was made in the current validation.
- Credential rotation is still unconfirmed. A name/presence-only check found `AI_API_KEY` in the ignored `.env` and absent from the process environment; its value was not read. Do not run live provider validation until rotation is confirmed and spend headroom is established.
- The current scenario report and machine-readable results now exist, but they are not release sign-off: no S01–S12 scenario has full end-to-end PASS evidence. The file-by-file acceptance gate remains incomplete.

### Credentials and host mapping

The ignored `.env` has all 11 named fields present. The existing config loader reads `.env` next to its YAML config in development, but presence alone does not map `AI_*` and `DECISION_*` to working providers. Exa and Firecrawl read their expected names. Jina has no tool. Do not mark the primary or Decisions profile operational until the application resolver accepts the exact names, keeps secrets in the backend/vault, and the installed build uses onboarding without `.env`.

## Build Brief phase checklist

This 14-step sequence is the execution order. Detailed component statuses and evidence are in the M1–M12 table below. Phase 3 is the pulled-forward installer spike. The installer build must remain green afterward.

| Phase | Scope | Status | Exit evidence still required |
|---|---|---|---|
| 1 | M1 engine stabilization | PARTIAL | Fix baseline Ruff/mypy/tests; prove permission, non-retry, retry-cost, visible-error and CLI contracts. |
| 2 | M2 native host and IPC | PARTIAL | Complete missing workspace composition, handshake, owned-process restart and clean shutdown. |
| 3 | Packaging spike | PARTIAL | Local Windows x64 per-user NSIS install and portable ZIP pass isolated bundled-backend `system.hello` / `system.health` smokes, including Unicode/space paths. GitHub run `53016291225` also passed clean-runner install and backend package smokes; native UI launch and full installed acceptance remain separate gates. |
| 4 | M3 streaming chat | PARTIAL | Deltas and Stop work through desktop; conversation survives application restart. |
| 5 | M4 agent activity and approval | PARTIAL | Real runtime events plus working Allow once and Deny controls. |
| 6 | M5 web research | PARTIAL | S02–S04 through the app; failed fetches remain absent from inspected-source claims. |
| 7 | M6 models, Decisions and spending | PARTIAL | Settings, native Decisions request and validated per-run/daily budget enforcement. |
| 8 | M7 conversations and memory | PARTIAL | S07, migrations, backup and restore. |
| 9 | M8 background tasks | PARTIAL | S08 executes once through restart and missed-schedule handling. |
| 10 | M9 integrations, files and artifacts | PARTIAL | S06 and traversal/junction/symlink refusal. |
| 11 | M10 consumer experience | PARTIAL | First chat workspace is implemented; remaining evidence includes visual/native interaction, themes and 100–200% scaling. |
| 12 | M11 security and failures | PARTIAL | Every specified failure has a real test, clear message and recovery path. |
| 13 | M12 release packaging and CI | PARTIAL | The local clean-checkout package and smoke passed at `bffa733`. GitHub CI run `53016291225` passed all jobs and its 2.0.0 artifact manifest/checksums were verified locally. The Windows CI job does not run native desktop UI E2E. |
| 14 | M12 acceptance and documentation | PARTIAL | Current scenario evidence and exact blockers are recorded in `ACCEPTANCE_REPORT.md` and `acceptance-results.json`; `RELEASE_CHECKLIST.md` records the remaining gates. S01–S12 and publish-ready deliverables do not yet meet their required evidence. |

## Current checklist

DONE requires implementation and the specified verification for that item. PARTIAL means some implementation or evidence exists. TODO means the target work is outstanding. BLOCKED requires a concrete external obstacle and recovery condition. A defect with an available fix remains actionable. Check a box only for DONE. The [evidence levels](PLAN.md#evidence-levels) describe individual checks, independently of milestone status.

| Item | Status | Implementation evidence | Verification evidence | Remaining work and exit check | Dependencies and blockers |
|---|---|---|---|---|---|
| [ ] M1 — ReAct engine hardening | PARTIAL | `c139d0c` atomic tool charges and compatibility alias; `1217b42` trust hardening; `f85530e` approval-gated mutation recovery, local retry classification, per-attempt reservations, error envelopes and Firecrawl mutation annotation; `deef386` operation-bound desktop approval propagation. Commit `b81e26a` adds the Mellumi CLI and public identity while retaining both legacy commands and the `reactmcp` package. | Current full offline suite: **434 passed**. Ruff check/format and mypy pass. `mellumi --help`, `reactor --help` and `reactmcp --help` all work. The refreshed native desktop suite passes **4/4** consumer groups, but does not exercise complete agent execution. | Verify full execution and approval behavior through native desktop consumers and exercise both real CLI execution paths. | Existing CLI and manager fixtures; full native agent execution remains incomplete. |
| [ ] M2 — Tauri 2 / Rust desktop host | PARTIAL | WIP checkpoint `9b9bd3b` contains the host, Windows Job Object wrapper and single-instance guard. Production builds select the bundled backend beneath Tauri's resource directory; release child environment is cleared and rebuilt from a small OS/runtime allowlist, including `PATH` for configured stdio tools. Commit `f02cddc` adds isolated native-test data paths, the native runner, Mellumi Windows packaging and updated app icons. Version metadata is aligned to 2.0.0 at `e6a01d6`. | At checkpoint `bffa733`, Rust format/check and **6 tests** pass. Native E2E passes **4/4** against `desktop/src-tauri/target/release/desktop.exe` at `build/native-e2e/20261231-193500373-57b3fc45/` and against the temporarily NSIS-installed executable at `build/native-e2e/20261231-193658092-8cdfc906/`. After version alignment, local `cargo fmt --check`, locked `cargo check`, and **6 locked Rust tests** pass. GitHub CI run `53016291225` passed clean-runner package/install/backend smokes and uploaded the verified unsigned 2.0.0 artifact. It did not run native UI E2E. | Verify controlled-crash recovery, upgrade/data preservation and full quit/process-reap behavior. Clean-runner native UI E2E remains outstanding. | PR #10 is merged; there is no public release. |
| [ ] M3 — Versioned JSON-RPC IPC and streaming chat | PARTIAL | Local `src/reactmcp/desktop/` protocol, dispatcher, backend, workspace and entrypoint. `AgentTurnRunner` streams through `AgentRuntime.astream`; desktop emits ordered public-text deltas, sends cancellation, and reconciles persisted turns. Commit `354984b` adds persisted settings and memory, Goals, approval-history and artifact IPC; the canonical main conversation is stable and protected from deletion. | Current offline suite: **434 passed**; desktop tests: **43 passed**; typecheck/build pass. Native E2E passes **4/4** groups. A regression verifies that the persisted memory-inclusion preference is used by chat unless a request explicitly overrides it. No provider request was made. | Implement negotiated v2; prove genuine streaming with an authorized provider, interleaving/EOF/cancel/long requests, and native recovery. Complete S01 and restart. | M1–M2. Live provider validation is gated on credential rotation and spend evidence. |
| [ ] M4 — MCP execution, activity events and approvals | PARTIAL | `mcp/manager.py`, `agents/invoker.py`, `core/policies.py`, tracer and CLI approval handler. `6094a2b` adds durable approval records and schema-v3 migration; `deef386`, `106dda2` and `5575f54` bind approvals to the active tool operation and policy revision, connect persistence/runtime/IPC, redact previews, expire unanswered requests and provide Allow once/Deny controls. Cancellation denies pending requests. | Full offline suite: **434 passed**; focused regressions cover allow, deny, expiry, cancellation, binding, redaction and duplicate response rejection. Current frontend typecheck, **43 tests**, build and Rust **6 tests** pass. Native approval flow remains unexercised. | Verify approvals and activity/trace behavior through the native desktop app; prove S09 and trace S11. | M1, M3. Native approval workflow remains unverified; live provider checks remain gated by rotation and spend confirmation. |
| [ ] M5 — Exa, Firecrawl and Jina research orchestration | PARTIAL | `servers/exa_web_search.py` and `servers/fire_crawl.py`. Jina appears in a local probe only. | Direct API observations below. No integrated research acceptance. | Add Jina Reader tool, source provenance, bounded orchestration and consent-aware failover. Run S02–S04. | M4, model profile, provider availability and bounded quotas. |
| [ ] M6 — Model management and OpenRouter Decisions / Jev integration | PARTIAL | `providers/models/`, `decisions/engine.py` and deterministic, LLM/local and Jev providers. `7b5539a` adds OS-vault credential storage; `6aa51fa` adds persisted provider/model/endpoint profiles, first-run setup without YAML, effective per-run budget limits and runtime reconfiguration. | Current full offline suite: **434 passed**; frontend typecheck, **43 tests**, production build and Rust **6 tests** pass. No installed-app credential round-trip or live request was made. Jev wire evidence remains mocked. | Bind the remaining `AI_*` and `DECISION_*` profiles, capability discovery and native Decisions adapter. Verify confidence, cost reconciliation and S05. | M1, M3–M4. Live validation is gated on rotation and spend evidence; Jev live service unverified. |
| [ ] M7 — Persistent conversations and personal memory | PARTIAL | `bbc76c5` SQLite/FTS store, `3103ed4` chat and agent adapter, `1217b42` context change. Commit `7b5539a` adds conversation create/rename/delete, persisted history/memory limits and schema-v1-to-v2 migration. Commit `9999e44` adds the protected main conversation, schema-v4 Goals, schema-v5 Markdown artifact CRUD/export, linked-Goal export, approval history, and memory clearing. Commit `354984b` wires saved memory inclusion through desktop settings and chat. Per-turn status, partial reply persistence and interrupted-turn recovery remain. | Current offline suite: **434 passed**, including restart/explicit-override coverage for memory preference and linked-Goal export. Native Library CRUD and the Settings preference flow pass in the **4/4** native suite. | Finish archive, search UI, memory lifecycle, import, backup/restore and rollback. Prove S01, S07 and recovery through the desktop app. | M3, isolated old-schema and corrupt backup fixtures; full S01/S07 scenario evidence remains incomplete. |
| [ ] M8 — Background tasks and scheduling | PARTIAL | `963e73b` adds the continuous worker pool, durable schedules/recurrence, bounded retry, cancellation token, priority aging, store wakeups and ambiguous-run interruption. `f5d79f1` starts/stops it with the desktop backend, runs the shared agent runner independently of foreground chat, and exposes active cancellation/restart recovery behavior to the backend. `37e5cf5` and `9603ab9` wire task create/review/cancel/results; `96975a4` and `f0c58ba` add pause/resume/retry/history with explicit consent for non-idempotent recovery. | Focused Python task/desktop run: **57 passed**. One-iteration benchmark smoke completed with zero failures or duplicate executions. Current native suite passes **4/4**, but does not verify task scheduling or recovery through the UI. | Verify recurrence, consent, crash recovery, notifications and S08 through the app. | M1, M4, M6–M7. Native task workflow remains unverified. |
| [ ] M9 — Integrations, filesystem and document workflows | PARTIAL | `f03a8fe` catalog/store; `66345f1` connect/test IPC; `2204f67` runtime registration and startup restore; `6680e26` explicit-test enable gate and disconnect; `0279301` exposes lifecycle and tool summaries. Current local work adds bounded Markdown artifact storage and typed desktop CRUD IPC. Executable servers require explicit trust; saved connections stay disabled until tested and enabled. | Full offline suite: **434 passed**. Local stdio server tests cover the backend/IPC lifecycle and runtime discovery; frontend tests: **43 passed**, typecheck and production build pass. Native Library CRUD passes in the current **4/4** suite; connector lifecycle is not exercised end to end. | Add scoped permissions, GitHub, native grants and document readers. Run S06 and S09 through the native app. | M4–M8, approved workspace, optional OAuth registration for selected connectors. |
| [ ] M10 — Consumer UI/UX | PARTIAL | Commit `9869dce` refreshes the Mellumi workspace, including production Softfold Velvet and `AvatarState`-derived presence. `ConversationSidebar.tsx`, `App.tsx`, `WorkspaceSurfaces.tsx`, `WorkspacePanels.tsx` and `ProviderSettingsCard.tsx` compose Chat, Feed, Ideas, Goals, Library and Settings; searchable side chats; avatar-first onboarding; task and approval activity; provider profiles, vault-backed credentials, appearance, connector controls and local Markdown notes. Commit `9f9d0a4` adds a local Vite-only Softfold review studio and comparison/motion evidence without provider calls. | At `bffa733`, frontend **43 tests**, TypeScript typecheck and Vite production build pass. Native suite passes **4/4** at `build/native-e2e/20261231-193500373-57b3fc45/` and against the installed app at `build/native-e2e/20261231-193658092-8cdfc906/`, covering onboarding, Feed/Ideas/Goals/Library, Settings/connectors/themes and sidebar/side-chat behavior. Local Chrome verification covers 9 expressions, 3 material variants and 36 refinement avatars; 320 px viewport has no horizontal overflow, with 0 browser errors and 0 remote requests. Motion capture contains 69 frames and the complete idle → thinking → working → success → idle sequence. | Complete screen-reader/contrast review and current DPI/error-recovery checks; verify remaining native acceptance scenarios. | M2–M9 incrementally. No live provider test without rotation and spend evidence. |
| [ ] M11 — Security, reliability and failure recovery | PARTIAL | `core/security.py`, policy engine, URL preflight, private trace creation mode and error wrapping. Commit `7b5539a` adds a keyring wrapper that refuses non-recommended backends and avoids plaintext config/database storage. | Offline vault tests use a synthetic keyring implementation; current packaged status smoke confirms OS credential-store capability. It does not prove a real secret round-trip. | Test SSRF and redirects, file grants, redaction, IPC resource limits, crash handling, dependencies and S09–S10. | M1–M10. Provider-controlled fetch destinations and OS-specific permissions need separate evidence. |
| [ ] M12 — Windows packaging, real-world acceptance and release | PARTIAL | PyInstaller one-folder backend, Tauri resources, per-user NSIS, portable ZIP and Windows CI packaging/smoke workflow are implemented. `0279301` adds the MCP lifecycle UI. | At `bffa733`, the Windows x64 release build, local clean-checkout package, NSIS backend install/uninstall, portable ZIP/backend, matching manifest and checksums, and native E2E against both direct and installed app all pass. Locked local Python, desktop and Rust gates pass. GitHub CI run `53016291225` passed clean-runner Windows packaging/install/backend smokes; the uploaded unsigned 2.0.0 artifact at PR merge ref `591521c6fef28687becfb8859bf789f3707e6554` has matching manifest and checksums. | Complete S01–S12 (live tests intentionally skipped for this pass), upgrade and user-data preservation. Screen-reader/contrast review, OS-vault round-trip and signing remain. | M1–M11. The user chose to skip live-provider tests. PR #10 is merged to main without a release. |

## Evidence for the current snapshot

**Source boundaries.** Paths in the table omit `src/reactmcp/` for engine modules. Phase 0 checkpoint `869c06e` contains the starter Tauri files, v1 Python IPC, desktop protocol tests, `BUILD_BRIEF.md` and the bounded probe script. It is explicitly WIP and does not contain a functional consumer UI. Follow-up commit `20839a5` removes unused PyWebView from the desktop extra and updates the lockfile. Commit `7b5539a` adds persistent desktop workspaces and OS-vault credential storage on top of the public-text streaming and durable chat-turn lifecycle work; protocol negotiation remains v1. The scheduler WIP remains outside this commit.

**Phase 0 baseline and first M1 run.** At the earlier checkpoint, the Phase 0 full offline run produced 317 passes and two failures. After M1 hardening, the suite produced 322 passes and one sidecar failure because `reactmcp.desktop.workspace` was missing; that module is now present. The offline suite at that checkpoint passed (325), and the M1-focused selection produced 145 passes. These historical tests do not verify a complete desktop scenario.

**Desktop diagnostics.** At the 2026-12-30 snapshot, the Windows release build completed; NSIS install/backend/uninstall and portable ZIP/backend smokes passed; and the refreshed native E2E passed **4/4** groups at `build/native-e2e/20261230-154730370-3d6f70da/`. Current offline evidence is **434** Python tests, **43** frontend tests, TypeScript typecheck, Rust format and **6** unit tests. The locally built release manifest is unsigned and records a dirty checkout. No full S01–S12 scenario, live provider behavior, real vault credential round-trip, or clean-runner CI is established.

**Direct provider probes.** Prior Windows development-session observations using the configured profiles and public inputs. The [probe script](../../scripts/providers.py) and ignored [redacted result file](../../build/providers.json) are development evidence only. No credentials or response bodies belong in Git. These observations were not rerun for this documentation change.

| Capability | Observed result | Evidence limit |
|---|---|---|
| OpenRouter auth, discovery and primary completion | HTTP 200 in 2,062 / 1,688 / 969 ms respectively. Five response characters, reported USD 0.00000204 for completion. | LIVE PASS for direct authentication and basic completion. Discovery advertises features, structured output still needs a schema test. |
| DeepSeek streaming and tool request | HTTP 200 in 1,078 / 1,235 ms. Seven stream deltas and a generated `get_time` call. Reported USD 0.00000497 / 0.00003441. | LIVE PASS for direct streaming and tool-call generation. No MCP invocation or desktop proof from this probe. |
| Perplexity decision | Saved probe shows HTTP 400 on chat completions. A separate direct request to `/api/v1/decisions` returned HTTP 200 in about 998 ms, a hosted choice, probabilities, confidence about 0.733 and reported cost zero. | LIVE PASS for a direct choice only. No production adapter invoked it. Reproduce through the adapter for S05. |
| Exa | HTTP 200 in 1,516 ms with two source URLs. | LIVE PASS for direct search. Ranking quality and synthesis remain open. |
| Firecrawl and Jina Reader | HTTP 200 in 1,953 / 5,781 ms with the MCP Tools title and 152,036 / 148,797 characters respectively. | LIVE PASS for direct content retrieval. Metadata completeness, quality and integration still require S03. |

**Scenario tracking.** No S01–S12 scenario has a recorded end-to-end pass. Record each [scenario](PLAN.md#real-world-scenarios) with its owning milestone, evidence labels and redacted report reference as it runs. Current gaps and prerequisites are in the checklist. A direct probe must never promote a desktop or installed scenario.

## Historical evidence — 2026-12-19

Retained for provenance. Old M0 maps to current M1, old M1 to M2–M3 and M10/M12, old M2 to M3/M7, old M3 to M8 and old M4 to M9. The former future-feature roadmap is superseded. The following observations, defects, branch names and test counts apply only to their original checkpoints. The storage and task commit abbreviation has been corrected against Git history.

## 1. Repository audit (baseline)

### State observed

- Working tree clean; current branch `feat/reactmcp-v2-modernization`, tracking
  `origin/feat/reactmcp-v2-modernization`. Local `main` also exists.
- No tags. No open/closed PRs could be listed: `gh` is installed but its bundled
  git launcher fails with `Access is denied` on Windows. Remote refs were read
  with `git ls-remote` (no tags).
- Recent history: v2 modernization stack (MCP v2 manager, providers, decisions,
  LangGraph runtime, CLI, rebuilt Exa/Firecrawl servers, docs rewrite,
  regression tests). No uncommitted work found.
- No `AGENTS.md` in this repository (none in nearby project folders either).
- 276 offline tests pass in 25.65s (`uv run pytest -m "not network"`).
- Ruff/mypy/format were not re-run in this baseline pass; CI configuration runs
  them on Python 3.11–3.13 plus a Docker build.

### Baseline measurements (Windows, 2026-12-19)

| Metric | Baseline | Method |
| --- | ---: | --- |
| Offline test suite | 276 passed / 25.65s | `uv run pytest -m "not network" -q` |
| `reactmcp --help` cold | 0.699s | subprocess wall time (uv + venv startup included) |
| Core imports | 0.517s | `import reactmcp.core.config, mcp.manager, core.budget` |
| Agent imports | 0.565s | `import reactmcp.agents.runtime` |
| Idle engine RSS | ~5.2 MB | same interpreter, after imports |
| First useful task | not measured | needs a configured provider and MCP servers |

These are engineering baselines, not product performance claims. Hardware: Windows
host, Python 3.12 venv, Node 24 / Rust 1.78 toolchain present.

### Capability inventory (existing v2)

- Strict Pydantic v2 config (version 2), `${VAR}` expansion, legacy v1 migration.
- MCP client: stdio + Streamable HTTP, paginated discovery, per-server failure
  isolation, bounded retries, JSON tool-result extraction.
- Tool registry with built-in profiles (`web`, `research`, `scraping`, `b2b`,
  `hybrid`), custom profiles, server profiles/allowlists, `max_tools`.
- Model providers: OpenAI-compatible presets (OpenAI, OpenRouter, vLLM, Ollama,
  custom), capability checks, fallbacks, cost-tracking callback.
- Decision Intelligence Layer: `choice`/`score`/`noul`, six tasks, deterministic
  / LLM / local / Jev providers, confidence policy, JSONL telemetry.
- `CostGuard` ledger with tool pre-charges and usage post-charges.
- Permission engine, approval requests, untrusted-output envelope, redaction,
  SSRF pre-flight validation, versioned JSONL traces.
- Standalone Exa and Firecrawl MCP servers with URL validation (Firecrawl) and
  parameter validation; Docker/Glama packaging.
- CLI: `run`, `tools`, `doctor`, `migrate-config`; deprecated `main.py` shim.

### Known defects / hardening gaps identified

1. **CostGuard TOCTOU:** `charge_tool` calls `check_available()` (lock released)
   and then appends/increments under a separate lock. Concurrent charges can
   collectively exceed `max_usd`. `charge_model` is atomic.
2. **Retry duplicate side effects:** `MCPManager.call_tool` retries every
   `MCPConnectionError` for every tool, including potentially mutating tools,
   even when the failure may have occurred after execution.
3. Memory baseline not yet captured with a clean process measurement (tooling
   attempts were confounded by other Python processes); startup/import figures
   are valid.
4. SSRF is a pre-flight DNS check; DNS rebinding and redirects are not pinned or
   re-validated on every hop (documented limitation). MCP HTTP uses
   `follow_redirects=False`; Firecrawl SDK redirect handling is not configurable.
5. Live Jev calls are untested (mocked wire contract only), as documented.

## Historical implementation batches

### Batch A — M0 stabilization/rebrand (in progress)

- Requirement: atomic budget reservations; no duplicate side effects from retries;
  ReActor product identity while preserving `reactmcp`; authoritative ledger.
- Implementation:
  - `docs/engineering/IMPLEMENTATION_LEDGER.md` (this file).
  - `pyproject.toml`: add `reactor` console-script alias (package stays `reactmcp`).
  - `src/reactmcp/cli.py`: product name derived from executable (`reactor` vs
    `reactmcp`) for help/version only.
  - `src/reactmcp/core/budget.py`: make `charge_tool` check-and-charge under one
    lock (atomic reservation); keep `charge_model` atomic; document semantics.
  - `src/reactmcp/core/config.py`: add `execution.retry_mutating_tools` (default
    false).
  - `src/reactmcp/mcp/manager.py`: retry only idempotent/read-only tools by
    default; retries for mutating tools require the explicit flag.
  - `src/reactmcp/agents/runtime.py`: pass the retry policy to `MCPManager`.
  - Tests: concurrent budget charges; mutating-tool retry default/flag.
  - README/CHANGELOG: ReActor positioning, `reactor` alias, compatibility note.
- Acceptance: concurrent charges never exceed budget; mutating tools not retried
  by default and are retried only with explicit opt-in; `reactor --help` works;
  full offline suite passes.
- Test evidence: **279 passed in 20.72s** (`uv run pytest -m "not network"`),
  mypy strict clean (37 source files), ruff format/check clean. `reactor
  --version` → `reactor 2.0.0`; `reactmcp --version` remains `reactmcp 2.0.0`.
  Baseline CLI help 0.699s / ~5.2 MB RSS; import baseline 0.517s (core) and
  0.565s (agent).
- Commit: `c139d0c` (`feat(reactor): add product alias, atomic budget charges
  and safe retry policy`).

### Batch B — M2 persistence/memory foundation (verified)

- Requirement: local-first persistence for conversations, messages and personal
  memory with WAL SQLite, FTS5 search, provenance, importance/confidence,
  retention fields, export and deletion; file permissions restricted to owner.
- Implementation:
  - `src/reactmcp/personal/storage.py` — `PersonalStore`, schema migration
    (`user_version = 1`), cascades, FTS5 triggers (insert/update/delete),
    BM25 search, memory CRUD/update, export, `0600` file modes.
  - `src/reactmcp/personal/__init__.py` — public exports.
  - `tests/test_personal_storage.py` — persistence/restart, FTS search and
    snippets, memory CRUD/update/delete, restart durability, cascade delete,
    export JSON, invalid inputs, update validation.
  - `docs/personal-storage.md` — data model, API, privacy/retention limits.
- Acceptance: CRUD survives restart; FTS stays correct across updates/deletes;
  export is valid JSON; invalid roles/kinds/values are rejected; full suite,
  mypy strict and ruff pass.
- Test evidence: **287 passed in 17.11s**; mypy strict clean (39 source files);
  ruff format/check clean.
- Commit: `bbc76c5` (`feat(personal): add durable task scheduling with safe
  recovery`; includes storage/memory and task-engine batches).

### Batch C — M3 persistent task engine (verified)

- Requirement: durable scheduled/recurring tasks, transactional state
  transitions, atomic claiming, bounded retries, approval gating, cooperative
  cancellation, and safe crash recovery that never auto-repeats ambiguous side
  effects.
- Implementation:
  - `src/reactmcp/personal/tasks.py` — `TaskStore` (schema v1 tasks/events,
    atomic `UPDATE ... RETURNING` claims, retry/backoff, approval, pause,
    cancel, explicit resume with side-effect guard, stale-lease recovery) and
    `TaskEngine` (registered runners, bounded concurrency, runtime cap,
    cancellation watchdog, recurring next-run computation).
  - `src/reactmcp/personal/storage.py` — added canonical `iso_utc()`.
  - `src/reactmcp/personal/__init__.py` — export task APIs.
  - `tests/test_personal_tasks.py` — once, recurring interval + until, retry
    backoff/max attempts, timeout → interrupted → explicit resume, approval
    gate, pause/cancel, atomic claim/no double execution, stale-lease recovery
    without auto-resume, daily/weekly scheduling.
  - `docs/tasks.md` — schedules, states, recovery semantics, limitations.
- Acceptance: recurring tasks chain correctly; failures retry then stop at
  max attempts; timeouts are interrupted, not retried; approval blocks execution;
  claims never duplicate; stale runs require explicit side-effect-aware resume.
  Full suite, mypy strict and ruff pass.
- Test evidence: **296 passed in 19.95s**; mypy strict clean (40 source files);
  ruff format/check clean.
- Commit: `bbc76c5` (same batch as the storage/memory foundation).

### Batch D — M4 integration catalog/registry (verified)

- Requirement: a curated integration catalog (provenance, capabilities,
  permissions, auth, install method, platform/status) plus persisted connection
  configuration that stores environment-variable names only, never secrets;
  explicit trust for executable MCP servers; clear blockers for registrations
  that require external OAuth client credentials.
- Implementation:
  - `src/reactmcp/personal/integrations.py` — `Integration`/`CATALOG` (Exa,
    Firecrawl, filesystem, browser, Gmail, Google Calendar/Drive, Outlook,
    OneDrive, Telegram), `IntegrationStore` with CRUD/enable/health/disconnect
    and trust/registration guards.
  - `src/reactmcp/personal/__init__.py` — export `IntegrationStore`.
  - `tests/test_personal_integrations.py` — catalog completeness, no-secret
    storage, duplicate handling, disable/disable persistence, executable-trust
    enforcement, registration gating, health persistence and restart survival.
  - `docs/integrations.md` — catalog, trust model, secret handling and blockers.
- Acceptance: catalog entries are complete; connect rejects registration-gated
  and untrusted executable integrations; secrets are never stored; health and
  disable state survive restart; full suite/mypy/ruff pass.
- Test evidence: **302 passed in 20.16s**; mypy strict clean (41 source files);
  ruff format/check clean.
- Commit: `f03a8fe` (`feat(personal): add integration catalog and non-secret
  connection registry`).

### Batch E — M2 chat/context/memory service (verified)

- Requirement: durable multi-turn conversations, bounded deterministic context
  assembly, optional memory retrieval, persisted turns with provenance, and a
  real adapter to the existing ReAct runtime; runner failures must not fabricate
  replies and must leave a visible user turn.
- Implementation:
  - `src/reactmcp/personal/sessions.py` — `ChatService` (conversation creation,
    history, `send`), `render_context` (bounded, truncation marker, memories
    labeled as data), `TurnResult`.
  - `src/reactmcp/personal/assistant.py` — `AgentTurnRunner` lazy config/runtime
    loading, context-prepended goal, profile/budget passthrough, empty-answer
    failure.
  - `src/reactmcp/personal/__init__.py` — exports.
  - `tests/test_personal_chat.py` — multi-turn history/memory provenance,
    context truncation/limit, runner failure leaves no assistant reply, empty
    input, conversation delete cascade, runtime prompt composition, empty-answer
    failure.
  - `docs/assistant-sessions.md` — turn flow, context policy, adapter and limits.
- Acceptance: turns persist across calls; prior turns/memory influence context;
  bounded context never silently exceeds budget; failures are visible; the
  runtime adapter composes context correctly. Full suite/mypy/ruff pass.
- Test evidence: **310 passed in 19.31s**; mypy strict clean (43 source files);
  ruff format/check clean.
- Commit: `3103ed4` (`feat(personal): add durable chat sessions with bounded
  memory context`).

## Historical external blockers

- `gh` PR/issue listing is broken by a bundled-git permission error; use
  `git ls-remote`/direct API alternatives if needed.
- Tauri packaging, OAuth credentials, model downloads and live third-party
  services are external prerequisites and are not claimed as working.
- No installer, release artifact or deployment has been produced.

Resume from the current checklist and the corresponding [plan](PLAN.md) section. Preserve working functionality and require code, tests, documentation and measured evidence for completion.
