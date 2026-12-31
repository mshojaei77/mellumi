# Evaluation and release evidence

Mellumi's detailed [engineering plan](engineering/PLAN.md#release-gates) defines scenarios S01–S12. This guide adds measurement discipline; it does not change scenario requirements or assert new results.

| Dimension | Measure / check |
| --- | --- |
| Agent reliability | Independently verified goal completion, valid tool arguments, bounded loops, timeouts and truthful failure states |
| Research | Source relevance, link validity, citation support, coverage of evidence, distinction between original and secondary sources |
| Memory | Recall of relevant preferences, provenance, update/delete correctness, context size, irrelevant or sensitive retrieval |
| Tasks | One execution per claim, restart recovery, missed-run semantics, cancellation, time zones, no ambiguous side-effect replay |
| Safety | Unauthorized mutations, denied/expired approvals, schema validation, untrusted tool output, secret redaction, isolation |
| Performance | First response latency, total task latency, input/output tokens, reported costs, unpriced calls, peak memory and package size |
| Desktop | Real UI responsiveness, accessibility, readiness, cancellation, failure recovery, persisted history, restart/upgrade/uninstall |
 
Use independently authored public/synthetic fixtures and local mock MCP servers for reproducible regressions. Use real authorized services only in bounded opt-in tests. Compare equivalent tasks, model versions, configurations and evidence requirements; do not infer product reliability from one successful request.

Report date, revision, environment, provider/model, input summary, execution IDs, evidence level, observed result, latency, usage, actual or unknown cost, redacted output evidence, failures and limitations. Separate OFFLINE PASS, LIVE PASS, DESKTOP PASS and INSTALLED PASS. Do not publish secret values, private conversations or raw credentials.

Historical evidence remains in the [implementation ledger](engineering/IMPLEMENTATION_LEDGER.md). No runtime tests were run by this documentation change.
