# Mellumi release checklist

**Current state:** not publish-ready. PR #10 was merged to `main` as `c5a6300bb1e2a79f49d3540edc3a4d3a4ac25c46` after explicit user authorization. No release tag or public release exists. This checklist is not approval to publish.

## Evidence gates

- [x] Python quality/test matrix (3.11, 3.12, 3.13) passed in GitHub Actions run [53016291225](https://github.com/mshojaei77/mellumi/actions/runs/53016291225).
- [x] Docker image build passed in the same run.
- [x] Windows x64 2.0.0 installer and portable ZIP built on a clean runner; installed and portable backend smokes passed.
- [x] Downloaded CI manifest revision matched PR merge ref `591521c6fef28687becfb8859bf789f3707e6554`; recomputed two package hashes and all three `SHA256SUMS` entries matched.
- [x] Local Windows native E2E passed 4/4 groups against both the release executable and temporary NSIS install. Scope is recorded in `ACCEPTANCE_REPORT.md`.
- [x] All five CI jobs and GitGuardian passed on the final PR head in run [53047658051](https://github.com/mshojaei77/mellumi/actions/runs/53047658051). This is CI evidence, not full scenario acceptance or fresh artifact-hash verification.
- [x] Post-merge `main` CI run [53049184632](https://github.com/mshojaei77/mellumi/actions/runs/53049184632) passed all five workflow jobs at merge commit `c5a6300`. The Windows job built the installer and portable ZIP and passed installed/portable backend smokes. This push run did not include GitGuardian; GitHub reported a non-failing Node.js 20 deprecation warning for two actions.
- [ ] Complete S01–S12 at the evidence levels in `PLAN.md`. Current statuses are in `acceptance-results.json`; no scenario is a full PASS.
- [ ] Complete S01–S08 and S11–S12 live-provider evidence. The user chose to skip live tests for this pass; make no provider calls and keep these scenarios blocked.
- [ ] Complete native screen-reader/contrast review, installed OS-vault credential round-trip, upgrade/data-preservation, and remaining crash/restart/quit checks.

## Release-content gates

- [x] Verify version alignment: Python package, changelog, Tauri config, Cargo, desktop package, Cargo lock and clean-runner artifacts all declare 2.0.0.
- [ ] Review README installation/first-run instructions, limitations, SECURITY.md, PRIVACY.md and third-party notices against verified shipped behavior.
- [ ] Produce final acceptance reports tied to the exact release revision and artifact checksums.
- [ ] Configure and verify code signing, or obtain an explicit decision changing the signing requirement. Current artifacts are unsigned; signing is not configured.
- [ ] Rebuild final installer and portable ZIP from the exact approved release revision; verify manifest, checksums, clean checkout and signatures.

## Authorized publication sequence

PR #10 is merged. Do not proceed with publication until every required gate above is evidenced and the user explicitly authorizes it.

1. Complete S01–S12 and the remaining acceptance, security, signing and documentation gates.
2. Build and verify release artifacts from the exact approved release commit.
3. Ask for explicit authorization before creating/pushing a version tag or publishing a GitHub release/package.
4. Publish only the verified artifacts and matching release notes; retain the manifest, checksums and acceptance reports.
