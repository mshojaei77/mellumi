# Mellumi roadmap

**Goal:** an approachable, local-first personal AI companion that can complete useful work under the user's control.

This is the public milestone view of the existing [M1–M12 engineering plan](docs/engineering/PLAN.md), not a competing implementation specification. The [implementation ledger](docs/engineering/IMPLEMENTATION_LEDGER.md) is authoritative for verification. Unchecked items are future work, not release claims or dates.

## 0. Establish the baseline and complete the identity migration (M1, M2, M12)

- [ ] Reproduce locked Python, frontend, Rust and Windows package gates on the current revision; record results separately from historical checkpoints.
- [ ] Verify native UI-to-Rust-to-sidecar chat, cancellation, failure display and persisted history in a real window.
- [ ] Migrate visible ReActor product strings to Mellumi; retain compatible CLI/package/config/IPC identities or introduce a tested migration.
- [ ] Plan old-to-new app data, installer identity, OS vault, upgrade and rollback behavior; never strand existing conversations or credentials.
- [ ] Resolve secret-rotation action noted in the historical ledger, scan tracked files/history and verify release assets and third-party notices.

## 1. Everyday chat and companion experience (M2, M3, M6, M7, M10)

- [ ] Implement real model onboarding, health and capability checks, credential storage, explicit provider/model selection and no silent cloud fallback.
- [ ] Negotiate genuine streaming and cancellation; preserve terminal outcomes and message history across restart.
- [ ] Deliver reliable conversation search, context budgeting, memory review/edit/delete, source provenance and export.
- [ ] Develop accessible responsive interaction, keyboard workflows and real runtime-driven companion character states (no simulated work or invented progress).
- [ ] Test S01 and S07 with real UI and authorized model calls.

## 2. Research, tools and artifacts (M4, M5, M6, M9)

- [ ] Integrate actual tool-call and approval events in the desktop workspace; show arguments, permissions, results and failure reasons safely.
- [ ] Validate Exa, Firecrawl and planned Jina paths against current official contracts; preserve primary sources and extraction provenance.
- [ ] Save Markdown and other supported artifacts through explicit workspace permissions; verify file contents, source links and audit trail.
- [ ] Validate optional Decisions/Jev paths and model capability profiles without granting authority through model decisions.
- [ ] Complete S02–S06 and S09, including denied actions and unavailable providers.

## 3. Persistent tasks and connected work (M8, M9, M10)

- [ ] Expose task creation, schedules, history, pause/cancel and approval in the actual desktop UI; clarify when the engine must run.
- [ ] Verify restart recovery, durable leases, missed runs, notifications, timezone handling and no duplicate side effects.
- [ ] Enable integrations individually only after authentication, consent, revocation and end-to-end checks; do not imply catalog entries are operational.
- [ ] Complete S08, S10 and S11 with independent persisted-state checks.

## 4. Publish-ready Windows release (M11, M12)

- [ ] Pass locked offline gates and clean-runner Windows builds; exercise actual installed UI, portable execution, upgrades and uninstall.
- [ ] Verify data retention on upgrade/uninstall, process cleanup, permission denial, security boundaries, redaction and recovery under failure.
- [ ] Complete all required S01–S12 evidence levels. Publish versioned, checksummed artifacts, build manifest, known limitations and signing status only after gates pass.
- [ ] Provide understandable first-run documentation and reproducible acceptance reports; do not claim cross-platform support before testing it.

## 5. Beyond the first verified release

Explore voice, multimodal inputs, carefully bounded browser/computer interaction, interactive spaces, cross-platform distribution and additional memory/task improvements. These are exploratory directions, not committed releases. Prioritize user-visible reliability and measured resource use over expanding the feature list.

## Release evidence

Use the [evaluation guide](docs/EVALUATION.md) and the existing [release gates](docs/engineering/PLAN.md#release-gates). Compilation, mocks, direct provider probes, native desktop and installed workflows are different evidence levels.
