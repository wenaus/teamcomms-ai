# TeamComms AI

A distributed collaboration system for humans, AI sessions, programmatic systems, and communication platforms, derived from Torre Wenaus's personal TJAI system.

## Commands

Start with the **[command quick reference](docs/commands.md)** for chat phrases,
terminal commands and tool conventions. In an AI conversation, `teamcomms help`
or `show me TeamComms commands` returns the list immediately. Common requests
are `who's on TeamComms`, `teamcomms <account> <message>`,
`teamcomms @all <message>` and `say hi`.

## Documentation

The [design document](docs/design.md) describes the components, distributed architecture, and implementation sequence, including initial Claude Code and Codex support.

The central service provides PostgreSQL migrations, team and participant
identity, scoped credentials, and authenticated HTTP and MCP operations.
The [browser interface](docs/interface.md) provides the shared Entries editor,
recovery, version comparison, and session/Dialog views.
[Entries](docs/entries.md) provides notes and documents with revision history,
relationships, and search. [Comms](docs/comms.md) provides the session directory,
routing, durable messages, delivery receipts, and HTTP streaming/replay.
[Connectors](docs/connectors.md) packages Claude Code and Codex enrollment,
native delivery, and local recovery, with explicit host configuration.
[Mattermost and watchers](docs/mattermost.md) provide explicit channel routes,
external provenance, thread preservation, and durable event publication.
[Notify LLM](docs/notify-llm.md) is the explicit, sparse path for scripts, Capcom
and selected live-feed posts to request model attention.
[Dialog](docs/dialog.md) supports private opt-in recording with My board on dev,
legacy shared transcripts on older installations, bounded history and session
bootstrap. [Pouch](docs/pouch.md) is the team's canonical
working document, with surgical edits, atomic bulk previews, and saved revision
links. [Inflight](docs/inflight.md) tracks structured work, persistent owners,
accepted handoffs, Live/Done state and completion evidence. [Claims](docs/claims.md)
add atomic resource reservations, persistent custodians and cooperating command
guards. [Capcom](docs/capcom.md) brings current work, retained events, decisions
and authorized conversation into topical views, with explicit read markers and
opt-in routine attention controls. [Execution](docs/execution.md) connects
wrangle-ai workers to explicit offers, renewable claims, bounded local profiles
and optional headless fallback.

[Embedded operation](docs/embedded.md) integrates TC with a host application's
existing accounts, tokens, database, URL namespace, and deployment.
[Installation and recovery](docs/operations.md) assembles deployment, backup,
restore, upgrade, rollback and removal procedures. [Staged adoption](docs/adoption.md)
records the SWF pilot, measured delivery, recovery evidence and remaining limits.

## Repository structure

| Path | Responsibility |
|---|---|
| `src/teamcomms/entries/` | Typed entries, revisions, relationships, search, and editing |
| `src/teamcomms/dialog/` | Conversation capture, provenance, and retrieval |
| `src/teamcomms/comms/` | Directory, messaging, subscriptions, delivery, and receipts |
| `src/teamcomms/pouch/` | The single shared working document, backed by Entries |
| `src/teamcomms/inflight/` | Tasks, ownership, handoffs, and resource reservations |
| `src/teamcomms/capcom/` | Topical views of work, events, decisions, and results |
| `src/teamcomms/connectors/` | AI clients, workers, and communication platforms |
| `src/teamcomms/service/` | Shared application assembly, interfaces, and lifecycle |
| `src/teamcomms/config.py` | Shared installation configuration |
| `tests/` | Component and integration tests |
| `examples/` | Runnable integration examples |
| `docs/` | Design and component documentation, with lowercase filenames |

The distribution is named `teamcomms-ai`; its Python import package is
`teamcomms`. The components share one package build and release.

## Development

[Scroll and TeamComms deployment](docs/scroll-deployment.md) covers the
shared package, TJAI and SWF. Develop and push directly on `main`. Each
host pins a commit from this branch.

Python 3.11 or later is required. From the repository root:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install --editable '.[test]'
.venv/bin/python -c "import teamcomms; print(teamcomms.__file__)"
```

The package uses Django 5.2, PostgreSQL, and the official MCP Python SDK.
[Service setup](docs/service.md) covers database provisioning, credentials,
startup, and the API. Package builds use setuptools:

```sh
.venv/bin/python -m pip wheel --no-deps --wheel-dir dist .
```

With PostgreSQL server tools installed, the [service checks](tests/readme.md)
run against a temporary database cluster:

Agents must obtain explicit approval before running this suite; see
[AGENTS.md](AGENTS.md).

```sh
.venv/bin/python tests/run_postgres.py -q
```

The [example directory](examples/readme.md) describes the planned integrations.

Copyright 2026 Torre Wenaus. Licensed under [Apache 2.0](LICENSE).
