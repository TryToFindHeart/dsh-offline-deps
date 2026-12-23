# dsh-offline-deps — Dependency Archive & Offline Index

> `dsh-offline-deps` (formerly `dsh-repro-audit`) is a **dependency archiving and offline indexing plugin for DeepSeek Harness**. The default archive root keeps the historical `.repro-audit` directory name so existing archives and indexes remain valid.

[简体中文](README.md) · Chinese is the default README (GitHub repository home and npm package page)

Dependencies downloaded by the AI while online are collected into one archive directory together with their lockfiles and real package files. When you move to an offline environment, look up the index and reinstall the exact same set with a single command — no hunting for versions or hand-writing dependency lists.

## What problem it solves

| Pain point | What this plugin does |
| --- | --- |
| The AI runs `npm install` / `pip install` in different directories and sessions, leaving downloads scattered | Watches successful install commands and archives automatically; can also backfill from past session logs |
| Offline, neither "what was installed" nor the package files themselves are available | Flattens lockfile copies into one archive root, parses ecosystem + name + version into `index.jsonl`, and downloads real tarballs / wheels verified by `integrity` |
| Moving to an air-gapped machine means guessing versions and searching for packages again | Copy the archive directory over and run the command in `OFFLINE-INSTALL.md` to reinstall offline |
| Inspecting the archive requires memorizing tool calls | A DSH settings page offers live configuration, fuzzy search, paging and manual archiving; new sessions also announce the index location and contents in the system prompt |

## Core capabilities

### 1. Automatic archiving and indexing
After a successful dependency install command, the plugin detects the command and its working directory from the `tools/result` event, **copies** (never moves) the project's lockfiles into the archive root, parses "ecosystem + package name + version" into `index.jsonl`, and writes an archive manifest `archive.json`.

Recognized install commands include `npm i/install/add/ci`, `pnpm i/install/add/fetch`, `yarn add/install`, `bun add/install`, `pip install`, `poetry add/install`, `uv add/pip install/sync`, `cargo add/install/fetch`, `go get/mod download/tidy`, `composer require/install/update`, `bundle add/install`, and `gem install`.

### 2. Session-log backfill
Forgot to archive a download, or it happened in another directory? `dep_backfill` (also the "Backfill from sessions" button on the settings page) reads `$DSH_HOME/sessions/**/session.v*.jsonl.zstd` logs, finds historical install commands and their working directories, and copies the lockfiles found there into the archive. No commands are executed and no original directories are modified.

### 3. Real offline package vaults
A lockfile list alone is not enough offline — you need the package files. With `offlineVault` enabled, archiving downloads real packages verified against the lockfile's `integrity` hashes and builds ready-to-use offline vaults:

- **npm / pnpm / yarn / bun**: tarballs plus a standard `npm cacache` for `npm ci --offline --cache <dir>`;
- **Python**: wheels in a wheelhouse for `pip install --no-index --find-links <dir>`;
- Each vault includes `OFFLINE-INSTALL.md` with a copy-pasteable offline install command.

Packages lacking `integrity` or failing verification are skipped and reported in warnings, never silently accepted as corrupt files.

### 4. Settings page and session prompt
- **Settings page**: in `Dependency Archive & Offline Index`, edit archive paths, scan limits, switches and the prompt section name; trigger manual archiving or backfill; fuzzy-search the index table by name, version, ecosystem, source or project. The table shows 10 rows per page with "Load more"; the Project column shows the live session name plus a 6-character short code, auto-scrolls smoothly when too long (pauses on hover), and copies the full title and session id on click.
- **Session prompt**: when an index exists, a `dependency-index` system-prompt section announces the `index.jsonl` path, the deduplicated dependency count, the ecosystem distribution, and a 4-column Markdown table of the first 40 deduplicated dependencies (name / version / ecosystem / source). Remaining rows are counted and `dep_index` is suggested for the full list.

## Quick start

### Install

```sh
dsh plugin --profile <name> add dsh-offline-deps
dsh --profile <name> --dump-config | grep dsh-offline-deps
```

Requires Node `>=18.0.0` (ESM only) and DeepSeek Harness `>=0.2.1-rc.5 <0.4.0-0`. Zero runtime dependencies; `dsh-research-core` is no longer needed, and the plugin mounts through Cordis.

**Older-host compatibility**: on DSH 0.2.x the settings-page routes fall back to `webServer.register` and config writes to `settings.update`, while `tools/result` live capture and session announcements work unchanged. Node 18 lacks built-in `zstd` decompression, so session-log backfill is unavailable; live archiving after online installs is unaffected. In that case a warning is logged at startup and a prominent "Node version too old" banner (with the current version and the 22.15+ upgrade hint) appears at the top of the settings page; clicking backfill also shows the concrete reason. Upgrade to Node 22.15+ to restore full historical backfill.

### First archive

Pick any of the three:

1. **Automatic**: let the AI install a dependency while online — archiving runs on success;
2. **Settings page**: open `Dependency Archive & Offline Index` and click "Archive now" (also replays session logs for backfill);
3. **Tool**: call `dep_archive`, optionally passing `path` and `projectLabel`.

### Move to an offline environment

```sh
# 1. Copy the whole archive root (default <profile>/.repro-audit/dependencies) to the offline machine
# 2. Open the corresponding vault directory there and read OFFLINE-INSTALL.md
# 3. Reinstall offline using the command it gives, for example:
npm ci --offline --cache <vault-dir>/npm
pip install --no-index --find-links <vault-dir>/pip -r requirements.txt
```

Offline, `dep_index` can still look up archived package names and versions without network access or guesswork.

## Settings page

| Area | Contents |
| --- | --- |
| Archive storage | Root directory for the index and archived lockfiles (absolute path); backups are stored flat in its `dependencies` subdirectory |
| Download location | Workspace root used for automatic scanning and archiving (absolute path) |
| Scan limits | `maxFiles`, `maxDepth`, `maxFileBytes` |
| Switches | Plugin enabled, auto-archive after install, announce index in session |
| Prompt section name | Stable system-prompt section name, default `dependency-index` |
| Actions | Save settings, reload, archive now, backfill from sessions, refresh, load more |
| Index table | Name / version / ecosystem / source / project; fuzzy search, deduplicated count alongside raw row count, click Project to copy |

The page talks to the host through `/api/offline-deps/*`, and configuration changes are persisted through `configEditor.edit` on 0.3.x or `settings.update` on 0.2.x. If a running host still loads an older build without the paging route, the page falls back to client-side deduplication, filtering and paging over `GET /state`, and prompts to restart DSH for full-index search.

## Tools at a glance

| Tool | Purpose | Main parameters |
| --- | --- | --- |
| `dep_archive` | Archive project lockfiles and rebuild the offline index (also builds a real package vault when `offlineVault` is enabled) | `path`, `projectLabel` |
| `dep_index` | Look up archived dependencies by name or ecosystem | `name`, `ecosystem`, `limit` |
| `dep_backfill` | Replay install commands from session logs and backfill the archive | `days` |
| `dep_vault` | Build or refresh a real offline package vault for one archived lockfile | `lockfile` (required, filename inside the archive root), `maxPackages` |

Three compatibility tools from the original package name remain mounted, but are no longer the main purpose of this plugin:
`repro_manifest` (records reproducibility evidence), `repro_check` (detects drift against a manifest), and `repro_card` (renders Markdown + SARIF report cards).

## Archive layout and index

Default archive root: `<profile>/.repro-audit/dependencies` (resolved from `root` + `archiveRoot`):

```text
dependencies/
├── index.jsonl                    # one dependency record per JSONL line
├── archive.json                   # archive manifest: lockfiles, hashes, counts, generator version
├── _dep-<id>-package-lock.json    # flattened lockfile copy
├── _dep-<id>-packages/            # real offline package vault
│   ├── npm/                       # tarballs + cacache
│   ├── pip/                       # wheelhouse
│   └── OFFLINE-INSTALL.md         # offline install instructions
└── ...
```

Example `index.jsonl` record:

```json
{
  "name": "@emnapi/runtime",
  "version": "1.11.3",
  "ecosystem": "npm",
  "source": "package-lock.json",
  "archivedPath": "_dep-workspace-package-lock.json",
  "lockfileHash": "<sha256>",
  "capturedAt": "2026-12-23T07:00:00.000Z",
  "project": "session:<session-id>"
}
```

**Deduplication**: a dependency is identified by ecosystem + package name + version. The settings page, session prompt, `summary.uniqueTotal` and `query.total` use deduplicated counts; `summary.total` and `query.rawTotal` keep the raw index row count so duplicate occurrences across projects remain visible.

**Project column**: `session:<id>` tags are resolved against DSH's live session project cache first, then the `session-flow` index and the first user message in compressed session logs, rendered as `<session title> <6-char code>`; unresolvable sessions show `会话 <6-char code>`.

## Archiving and backfill mechanics

- **Live capture**: triggered by `tools/result`; the absolute `cwd` of the install command is honored as the archive project root instead of being rejected as out-of-bounds.
- **Historical backfill**: reads zstd-compressed JSONL under `$DSH_HOME/sessions`, extracts `tool/call` commands and `workdir`, and copies lockfiles by absolute path; `days` limits the time window. Requires Node 22.15+ for `zstd` decompression; on Node 18 it degrades with an explicit notice.
- **Supported lockfiles**: `package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml` (including v9 quoted keys and peer suffixes), `yarn.lock`, `bun.lockb`, `poetry.lock`, `Pipfile.lock`, `requirements.txt`, `uv.lock`, `environment.yml/yaml`, `Cargo.lock`, `go.sum`, `composer.lock`, `Gemfile.lock`, `renv.lock`.

## Host routes

Five routes back the settings page, all registered through `connection.fetch.register`:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/offline-deps/state` | Live config, index summary, dependency rows and session title map |
| `POST` | `/api/offline-deps/entries` | Fuzzy-filtered, paginated dependency rows |
| `POST` | `/api/offline-deps/config` | Validate and persist writable settings |
| `POST` | `/api/offline-deps/archive` | Manual archive; `backfill: true` also replays session logs |
| `POST` | `/api/offline-deps/backfill` | Session-log backfill only |

## Configuration

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | `false` disables all tools and the settings page |
| `root` | `.repro-audit` | Root directory for the index and archive records |
| `workspaceRoot` | `process.cwd()` | Project paths must resolve inside it (overridden by the absolute cwd during live capture) |
| `maxFiles` | `2000` | Maximum files visited per scan |
| `maxDepth` | `6` | Maximum directory depth |
| `maxFileBytes` | `8388608` | Maximum bytes hashed per file (8 MiB) |
| `archiveRoot` | `dependencies` | Archive directory, resolved relative to `root` |
| `autoArchive` | `true` | Archive and index automatically after successful install commands |
| `offlineVault` | `true` | Also download real offline package files when archiving |
| `offlineVaultMaxPackages` | `2000` | Maximum packages downloaded per automatic vault build |
| `autoArchivePrompt` | `true` | Announce the dependency index in new sessions |
| `sessionPromptName` | `dependency-index` | Stable name of the system-prompt section |

Writable on the settings page: `enabled`, `archiveRoot`, `workspaceRoot`, `autoArchive`, `autoArchivePrompt`, `sessionPromptName`, `maxFiles`, `maxDepth`, `maxFileBytes`. Change `root`, `offlineVault` and `offlineVaultMaxPackages` through `cordis.patch.yml` or profile config.

## Security boundaries

- **Read-only on project code, writes only to the archive root**: never executes project code, never builds the project, never modifies the source project.
- **Bounded work**: caps on scan files, depth, hashed bytes, session log files, title cache and downloaded packages.
- **Integrity checks**: offline packages are verified against the lockfile's `integrity`; missing or failing entries are skipped and reported.
- **Path containment**: project paths must stay inside the allowed workspace and archive filenames cannot escape the archive root; invalid input fails loudly with a readable error.

## Development and checks

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm test
pnpm run build
pnpm run verify:package
pnpm run check
```

`pnpm run check` is the single aggregate gate. Tests cover lockfile parsing, install-command detection, archiving and deduplication, session-log backfill, offline vaults, session-title resolution, host route contracts, settings-page fallback and package checks.

## License

Apache-2.0, see [LICENSE](LICENSE).
