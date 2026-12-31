# Mellumi release checklist

**Current state:** blocked; PR #10 is draft and unmerged. This checklist is not approval to merge, tag or publish.

## Evidence gates

- [x] Python quality/test matrix (3.11, 3.12, 3.13) passed in GitHub Actions run [53003833135](https://github.com/mshojaei77/mellumi/actions/runs/53003833135).
- [x] Docker image build passed in the same run.
- [x] Windows x64 installer and portable ZIP built on a clean runner; installed and portable backend smokes passed.
- [x] Downloaded CI manifest revision matched PR merge ref `72ce3781aa06aa74d38706b6e661d8c85875a656`; recomputed two package hashes and all three `SHA256SUMS` entries matched.
- [x] Local Windows native E2E passed 4/4 groups against both the release executable and temporary NSIS install. Scope is recorded in `ACCEPTANCE_REPORT.md`.
- [ ] Complete S01–S12 at the evidence levels in `PLAN.md`. Current statuses are in `acceptance-results.json`; no scenario is a full PASS.
- [ ] Complete S01–S08 and S11–S12 live-provider evidence. The user chose to skip live tests for this pass; make no provider calls and keep these scenarios blocked.
- [ ] Complete native screen-reader/contrast review, installed OS-vault credential round-trip, upgrade/data-preservation, and remaining crash/restart/quit checks.

## Release-content gates

- [ ] Verify a clean-runner `2.0.0` installer and portable ZIP. Tauri config, Cargo, desktop package and Cargo lock now align; the verified `0.1.0` CI artifacts are historical only.
- [ ] Review README installation/first-run instructions, limitations, SECURITY.md, PRIVACY.md and third-party notices against verified shipped behavior.
- [ ] Produce final acceptance reports tied to the exact release revision and artifact checksums.
- [ ] Configure and verify code signing, or obtain an explicit decision changing the signing requirement. Current artifacts are unsigned; signing is not configured.
- [ ] Rebuild final installer and portable ZIP from the exact approved release revision; verify manifest, checksums, clean checkout and signatures.

## Authorized publication sequence

Do not proceed until every required gate above is evidenced and the user explicitly authorizes publication.

1. Update the draft PR with final evidence and obtain review.
2. Ask for explicit authorization before merging to `main`.
3. After merge, build and verify the release artifacts from the exact release commit.
4. Ask for explicit authorization before creating/pushing a version tag or publishing a GitHub release/package.
5. Publish only the verified artifacts and matching release notes; retain the manifest, checksums and acceptance reports.
