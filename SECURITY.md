# Security policy

Mellumi is in development. It is not a verified production security boundary or a sandbox for arbitrary MCP servers.

Review [security and cost controls](docs/security.md) before connecting tools. Only connect trusted, reviewed servers; use least privileges and explicit approval for sensitive operations. A model or tool response cannot authorize an action. Local SQLite data is not encrypted by the application. Hosted inference and integrations may receive user data. Cost ceilings cannot guarantee a cap for unpriced usage.

## Reporting vulnerabilities

Use GitHub private vulnerability reporting if available, or contact the maintainer privately through their profile. Include affected revision, impact and minimal redacted reproduction. Never post credentials, private traces, personal records or exploit payloads affecting real systems publicly. Rotate exposed credentials immediately.

## Release review

Verify policy and approval gates, child-process lifecycle and trust, URL validation, redaction, storage isolation, export/deletion, dependency provenance, artifact hashes and installer upgrades before publishing. See [roadmap](ROADMAP.md) and [release gates](docs/engineering/PLAN.md#release-gates).
