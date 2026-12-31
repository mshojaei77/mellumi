# Mellumi release-candidate acceptance report

**Assessment date:** 2027-01-01

**Verdict:** **NOT PUBLISH-READY**

**Source:** `main` at merge commit `c5a6300bb1e2a79f49d3540edc3a4d3a4ac25c46`

**Review:** [PR #10](https://github.com/mshojaei77/mellumi/pull/10), merged without a release after explicit user authorization
**Machine-readable results:** [`acceptance-results.json`](acceptance-results.json)

This is a current evidence report, not release sign-off. No S01–S12 scenario has all required end-to-end evidence. No release tag or public release exists.

## Environment and evidence scope

- Local native validation ran on Windows 11 Pro `10.0.26300`, x64.
- GitHub Actions run [53016291225](https://github.com/mshojaei77/mellumi/actions/runs/53016291225) passed at PR head `aa9f703201a74b032baa2f6d446fcd4360a0a73e`. The workflow used `ubuntu-latest` for its Python 3.11/3.12/3.13 matrix and Docker image build, and `windows-latest` for desktop packaging and smoke tests.
- All five PR CI jobs plus GitGuardian passed in run [53047658051](https://github.com/mshojaei77/mellumi/actions/runs/53047658051) at PR head `6b3a589d665a535115e305bee864841192f715e7`. The run verifies the integrated source and packaging/backend smoke, not native UI acceptance or S01–S12.
- Post-merge `main` CI run [53049184632](https://github.com/mshojaei77/mellumi/actions/runs/53049184632) passed all five workflow jobs at merge commit `c5a6300bb1e2a79f49d3540edc3a4d3a4ac25c46`, including the Python matrix, Docker build, Windows installer/portable packaging, and installed/portable backend smokes. This run did not include GitGuardian. GitHub emitted a non-failing Node.js 20 deprecation warning for `actions/checkout@v4` and `astral-sh/setup-uv@v5`.
- The PR merge ref at artifact verification was `591521c6fef28687becfb8859bf789f3707e6554`.
- Locked local checks at application checkpoint `bffa733` passed: 434 offline Python tests; Ruff format/check; mypy on 51 files; 43 desktop tests, TypeScript typecheck and Vite build; Rust format/check and 6 tests; and `pnpm audit` with no known vulnerabilities.
- Local native E2E passed 4/4 groups against the release executable and 4/4 against a temporary NSIS installation. These groups cover onboarding, Feed/Ideas/Goals/Library, Settings/connectors/themes/responsive layouts, and sidebar/side-chat behavior. They do not constitute S01–S12 acceptance.
- The clean-runner Windows job built, installed and smoke-tested the NSIS package, extracted and smoke-tested the portable ZIP, and uploaded artifacts. It did **not** run native UI E2E.
- At `e6a01d6`, the Tauri config, Rust package, desktop package and Cargo lock all declare `2.0.0`. Local verification passed: 43 desktop tests, TypeScript typecheck, Vite production build, Rust format check, locked Cargo check, and 6 locked Rust tests. The passing clean-runner build below confirms the resulting `2.0.0` installer and portable ZIP.
- The local package emitted non-fatal PyInstaller hidden-import/collection warnings involving optional `fastmcp` and `pycparser` tables. They were not represented as successful inclusion checks.

## Scenario results

| Scenario | Status | Evidence and remaining requirement |
|---|---|---|
| S01 — Workday plan and reopened history | **BLOCKED** | No genuine provider-backed schedule was run in the desktop or reopened after restart. Live tests were skipped at the user's direction. |
| S02 — Recent MCP developments with primary sources | **BLOCKED** | No current integrated Exa research run or source-verified desktop briefing was performed. Earlier direct probes do not satisfy this scenario. |
| S03 — Official MCP documentation extraction | **BLOCKED** | No current independent Firecrawl and Jina Reader workflow was run through Mellumi. Historical direct probes are not app acceptance. |
| S04 — Compare maintained personal assistants | **BLOCKED** | No live research, repository inspection and cited comparison were performed through the app. |
| S05 — Local versus hosted inference | **BLOCKED** | No production-path Decisions request, validated choice/confidence or cost/latency comparison was exercised. |
| S06 — Research and save an approved Markdown note | **BLOCKED** | Native Library CRUD and offline artifact checks exist, but no provider-backed research-to-approved-file workflow, verified bytes and citations were completed. |
| S07 — Remember, edit and delete a preference | **BLOCKED** | Persistence-related offline checks exist, but the full two-conversation recall/edit/delete scenario and required live recall were not performed. |
| S08 — Scheduled research across restart | **BLOCKED** | Scheduler implementation and offline tests exist, but no exactly-once live run after restart with result, history and notification was observed. |
| S09 — Approve one file write and deny a sensitive operation | **PARTIAL** | Offline approval tests cover operation binding, allow/deny, expiry, cancellation and redaction. The native UI workflow and hostile-document/tool-result scenario were not exercised end to end. |
| S10 — Provider/tool failures and restored service | **PARTIAL** | The offline suite passed, but the complete failure matrix is not mapped to this scenario. Desktop error/recovery and live restored-service evidence are absent; live tests were skipped at the user's direction. |
| S11 — Full installed desktop workflow and restart | **BLOCKED** | Native E2E covers individual workspaces, not the specified full provider → research → activity → artifact → task → memory workflow. No live provider request was made. |
| S12 — Install, configure, chat, restart, upgrade and uninstall | **BLOCKED** | Clean-runner install/backend/uninstall and local native installed-app checks passed. Upgrade/data preservation, complete first-run live setup and uninstall preservation remain unverified. |

The machine-readable file records each result and its evidence limitations. `PARTIAL` and `BLOCKED` are not passes.

## CI artifact verification

Run `53016291225` completed successfully: Python quality/test jobs for 3.11, 3.12 and 3.13; Docker image build; and Windows x64 package/install/backend and portable ZIP smoke job.

Downloaded files are available locally under the ignored path:

`build/remote-ci-53016291225/mellumi-windows-x64-591521c6fef28687becfb8859bf789f3707e6554/`

The manifest revision matches the PR merge ref, records a clean checkout and `signed: false`, and the two package hashes plus all three `SHA256SUMS` entries were recomputed and matched.

| Artifact | SHA-256 |
|---|---|
| `Mellumi_2.0.0_x64-setup.exe` | `999c20b9610c681e9ae744fc4d45dab36e280399c601c58fb29bb69e954c0ae3` |
| `Mellumi_2.0.0_x64-portable.zip` | `9a67021eb73e020088bcc9cb8dcc40b534fa3b655ec6c96b6156ceac1e62e79b` |
| `release-manifest.json` | `a0a68bb9f3ef50830beb8db10b91a6ed19ea07d02fb6d6ea6e19769f2b410567` |

These are unsigned `2.0.0` CI validation artifacts, not a release. The workflow artifact is retained for 14 days. The earlier `0.1.0` artifact is superseded for this candidate.

## Blocking gates and next actions

1. **Live validation:** The user chose to skip live-provider tests. No provider calls were made in this assessment; its live-test spend is $0.00. Account headroom was not checked, and all scenarios requiring live evidence remain blocked.
2. **Scenario evidence:** Complete S01–S12 at the evidence levels specified in `PLAN.md`, using the real desktop and isolated data. Record actual provider/model, redacted evidence, latency, usage and cost only when observed.
3. **Desktop and data lifecycle:** Complete screen-reader/contrast review, installed-app OS-vault round-trip, upgrade/data-preservation, and remaining crash/restart/quit and task-recovery checks.
4. **Version and release docs:** Metadata and the clean-runner artifacts now align to `2.0.0` in Tauri config, Cargo and `desktop/package.json`. Review README, SECURITY, PRIVACY and third-party notices against shipped behavior. Tauri documents `tauri.conf.json > version` as the recommended app-version source ([Tauri v2 distribution docs](https://v2.tauri.app/distribute/)).
5. **Signing and authority:** Code signing is not configured. Do not publish unsigned artifacts as a signed release. PR #10 was merged only; the user has not authorized tagging or publication.

No release is recommended until these gates have evidence and the exact final artifacts are rebuilt and verified.
