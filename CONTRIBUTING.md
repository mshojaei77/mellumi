# Contributing to Mellumi

Read [README.md](README.md), [ROADMAP.md](ROADMAP.md), [AGENTS.md](AGENTS.md), the [engineering plan](docs/engineering/PLAN.md) and [ledger](docs/engineering/IMPLEMENTATION_LEDGER.md). The detailed plan and evidence ledger govern implementation; do not create a parallel roadmap.

Choose a focused issue, reproduce the baseline, preserve compatibility and add a regression test that fails before the fix. Follow the [Python development guide](docs/development.md) or [desktop guide](desktop/README.md). Run applicable locked checks and report exact commands, results and limitations. Distinguish offline fixture tests from real provider, native UI and installed acceptance. Do not expose keys or personal data; live tests use authorized public/synthetic inputs and bounded spend.

Contributions to agent reliability, accessible UX, model support, MCP tools, memory, scheduling, evaluation and documentation are welcome. Avoid unrelated rewrites and simulated progress. Update the implementation ledger after each coherent engineering change. Discuss breaking changes and migrations before implementation.

Original contributions are MIT-licensed. Preserve existing copyrights and third-party notices. For security reports use [SECURITY.md](SECURITY.md).
