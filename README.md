<div align="center">
  <h1>Mellumi</h1>
  <p><strong>A little help. A lot of possibilities.</strong></p>
  <p>An open-source personal AI companion.</p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-15803d?style=flat-square" alt="MIT license" /></a>
    <img src="https://img.shields.io/badge/Python-3.11%2B-475569?style=flat-square" alt="Python 3.11 and newer" />
  </p>
  <p>
    <a href="#quick-start"><strong>Quick start</strong></a> ·
    <a href="#what-is-in-the-repository"><strong>What’s here</strong></a> ·
    <a href="#project-status"><strong>Status</strong></a> ·
    <a href="#contribute"><strong>Contribute</strong></a>
  </p>
</div>

Mellumi brings a configurable AI model and MCP tools into a personal workspace. The Python engine is packaged as `reactmcp`; the desktop client is built with Tauri 2 and SolidJS. Conversation and task state use a local SQLite database. When you choose a hosted model or remote tool, the inputs needed for that request go to that service.

## Project status

Mellumi is in active development. The repository contains a Python CLI and a Windows-first desktop app, but there is no supported public installer or stable release yet. Full desktop, upgrade, and real-provider acceptance is still in progress.

Offline tests cover engine, storage, IPC, and frontend behavior. They do not prove every workflow in the installed app. Check the [implementation ledger](docs/engineering/IMPLEMENTATION_LEDGER.md) for current evidence and open work.

## What is in the repository

- **Python engine and CLI:** run a goal with configured models and MCP tools.
- **Personal services:** local conversations, memory, scheduled tasks, goals, and Markdown notes.
- **Desktop source:** Chat, Feed, Ideas, Goals, Library, Settings, provider setup, and MCP connection controls.
- **Safety controls:** local tool policies, explicit approval for sensitive actions, bounded budgets, and redacted diagnostics.

Some desktop workflows and integrations still need native or live-service verification. See the [security notes](docs/security.md) before connecting tools or hosted providers.

## Quick start

You need Python 3.11 or newer and [uv](https://docs.astral.sh/uv/). Mellumi’s Python package is currently installed from this repository rather than PyPI.

```bash
git clone https://github.com/mshojaei77/mellumi.git
cd mellumi
uv sync --extra agent
uv run mellumi --help
```

Create a local configuration file, for example `mellumi.local.yaml`, and set the credential environment variable it names. Local `*.local.yaml` files are ignored by Git.

```yaml
version: 2
models:
  default:
    provider: openai
    model: your-model-id
    api_key_env: OPENAI_API_KEY
default_model: default
execution:
  max_usd: 0.25
```

Run a configured goal:

```bash
uv run mellumi doctor --config mellumi.local.yaml
uv run mellumi run "Help me plan a focused workday" --config mellumi.local.yaml
```

The selected provider may charge for use. A local Ollama model can keep inference on your device; Mellumi does not download a model or silently switch to a hosted provider.

### Compatibility

The Python import package remains `reactmcp`. The `reactor` and `reactmcp` commands, existing configuration names, `REACTOR_*` environment variables, desktop data directory, and native app identifier remain for compatibility. `mellumi` is the new consumer-facing CLI name.

## Development

```bash
uv sync --all-extras
uv run ruff format --check .
uv run ruff check .
uv run mypy
uv run pytest -m "not network"
pnpm --dir desktop test
pnpm --dir desktop typecheck
pnpm --dir desktop build
```

The [architecture guide](docs/architecture.md), [configuration guide](docs/configuration.md), [integration guide](docs/integrations.md), and [task guide](docs/tasks.md) describe the current interfaces.

## Contribute

Bug reports, focused pull requests, documentation, and setup feedback are welcome. Start with [open issues](https://github.com/mshojaei77/mellumi/issues) and read [development instructions](docs/development.md). Keep credentials and private data out of issues and pull requests.

## Sponsors and technology partners

API credits, compute access, model evaluation access, and developer support help with integration and reliability testing. A sponsorship does not buy favorable results or exclusive placement. Naming a provider in code or documentation does not imply its sponsorship or endorsement.

[Discuss API credits or a developer partnership](https://github.com/mshojaei77/mellumi/issues/new?title=API%20credits%20or%20technology%20partnership)

## Investment and private collaboration

We welcome private conversations about early-stage funding and collaboration around desktop delivery, provider evaluations, and reliability. [Contact the maintainer through GitHub](https://github.com/mshojaei77/mellumi/issues) to request a private channel.

## License

Mellumi is available under the [MIT license](LICENSE).
