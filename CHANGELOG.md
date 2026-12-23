# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Renamed the plugin from `dsh-repro-audit` to `dsh-offline-deps` (package name, Cordis plugin id, `/api/offline-deps/*` routes, settings locale and tool descriptions). The default archive root stays `.repro-audit` for compatibility with existing archives.

### Added

- Configurable dependency archiving: `dep_archive` copies project lockfiles into a unified archive root, parses package names/versions and rebuilds `index.jsonl`; `dep_index` looks them up offline. Successful dependency-install commands are auto-archived via the `tools/result` event, and a system-prompt section advertises the index when it exists. Configurable via `archiveRoot`, `autoArchive`, `autoArchivePrompt` and `sessionPromptName`.
- `dep_backfill` replays install commands from retained DSH session logs (`$DSH_HOME/sessions/**/session.v*.jsonl.zstd`), locates their working directories, and copies lockfiles found there into the archive — recovering dependencies installed in another directory or session after the fact.
- `dep_vault` materializes real, offline-installable package files for an archived lockfile: verifies npm tarballs and Python wheels against `integrity` hashes, builds a standard npm `cacache` and Python wheelhouse, and writes `OFFLINE-INSTALL.md` with a one-command offline reinstall. Enabled by default via `offlineVault` / `offlineVaultMaxPackages` (default 2000); packages without `integrity` or failing verification are skipped and reported.
- A dedicated **Dependency Archive** settings page (web client plugin) with live configuration forms, manual archive triggers and a browsable dependency-index table. Host routes under `/api/offline-deps/*` back the page (state/entries/config/archive/backfill); settings are persisted through `configEditor.edit`.
- The settings-page dependency table shows 10 rows at a time with a "Load more" button and fuzzy search across name, version, ecosystem, source and project, backed by `POST /api/offline-deps/entries`.
- The session system-prompt section now renders the dependency index as a Markdown table (name / version / ecosystem / source).
- The index is deduplicated by ecosystem + package name + version for display and session prompts: `summary.uniqueTotal` and `query.total` report unique dependencies while `summary.total` and `query.rawTotal` retain the raw index row count. The settings page shows both the unique total and the raw row count, plus the shown/available count for the current list.
- The settings-page Project column resolves `session:<id>` tags against DSH's live session project cache (with the session-flow index and compressed session logs as fallbacks) and renders `<session title> <short code>`; long labels scroll horizontally and a left click copies the full title plus session id.
- Long Project labels now auto-scroll smoothly without a scrollbar (pause on hover); click still copies the full title and session id.
- Simplified Chinese is now the default external README (`README.md`), with the English version at `README.en.md`; package files and packaging checks were updated accordingly.
- Rebuilt `README.md` and `README.en.md` from scratch around the plugin's actual purpose — dependency archiving, offline indexing, session-log backfill, offline package vaults and the settings page — removing the obsolete reproducibility-audit narrative; aligned package description, keywords and repository URLs.
- Lowered the compatibility floor to Node `>=18.0.0` and DeepSeek Harness `>=0.2.1-rc.5 <0.4.0-0`, removed the `dsh-research-core` peer dependency by inlining the REP core, and added DSH 0.2.x fallbacks (`webServer.register`, `settings.update`) so live install capture, the settings page and session prompts keep working. On Node 18, zstd session-log backfill degrades with an explicit notice while live archiving stays active.

### Fixed

- `dep_archive` now parses pnpm v9 lockfiles with quoted `name@version` keys and peer-dependency suffixes; absolute `cwd` from install commands is honored as the workspace root instead of being rejected as out-of-bounds.
- Install-command detection now covers compound commands, `Set-Location`/`cd` working-directory hints and additional argument fields, so dependencies installed outside the default workspace root are archived.
- `OFFLINE-INSTALL.md` is always written as UTF-8 from the shared renderer; added a Chinese-title assertion in the test suite to guard against encoding regressions.
- Documentation rewritten in English and Simplified Chinese to match the seven tools, session-log backfill, offline vault, settings page and current configuration defaults; the unused Spanish, Portuguese and Hindi READMEs were removed.
- Settings-page dependency table falls back to client-side deduplication, filtering and paging over `GET /state` when a running host has not yet loaded `POST /entries`, preventing an empty "0 / 0" table; a non-intrusive notice prompts to restart DSH for full-index search and paging. The "Load more" button sits below the table, and the shown/total counts use the same deduplicated semantics as the normal path.
- Removed the 200-row cap on `GET /state` and the default `query()` limit, plus the 2000-row cap on `POST /entries`; the full deduplicated index is now available without an arbitrary row ceiling.
- Sessions newer than the last `session-flow` index snapshot no longer show a generic label: their title is derived from the first user message in `session.v4.jsonl.zstd`, and unresolvable sessions show "会话 <short code>" instead of "未命名会话".
- The Project column prefers the live session name from `$DSH_HOME/storages/session_projcache/sessions/<id>.json` over the stale session-flow snapshot, and shows the full session name instead of truncating it to 10 characters.

## [0.1.19] - 2026-12-22

- Migrate peer/dev dependency from scoped `@perrylink/dsh-research-core` to bare `dsh-research-core`.

## [0.1.18] - 2026-12-21

- Maintenance release: sync the latest repository state, metadata and documentation.

## [0.1.17] - 2026-12-20

- Add v2 modules, tests and main-entry wiring.

## [0.1.16] - 2026-12-18

- Compatibility: verify against DeepSeek Harness 0.3.0-rc.4 and refresh the README verification stamps; devDependencies/toolchain pins are aligned to 0.3.0-rc.4 (engines.dsh/peers only append >=0.3.0-0 <0.4.0-0 where the previous range did not already admit it).

## [0.1.15] - 2026-12-15

### Fixed

- Security, correctness, documentation, and DSH 0.3.x compatibility fixes from the 2026-12-14 audit; peer dependencies aligned to the 0.3 line.

## [0.1.14] - 2026-12-13

### Changed

- Docs: the five-language README hero is now a **real tool-result-card screenshot** instead of an illustrative banner — `docs/assets/dsh-repro-audit-tool-card-2026-12-13.png`, captured with Playwright from the live DeepSeek Harness `dsh-v0.3.0-rc.1` Web UI rendering a fixture session whose tool results are this plugin's genuine `repro_card` output. The repository ships no samples/quickstart. The tool input is the repository itself: repro_manifest runs its real read-only bounded scan of this clean working tree (record store under /tmp), repro_check consumes that real manifest, and repro_card renders it. No input was constructed beyond choosing the default workspace root; the outputs are the tools' genuine render() text. `capture.json` (new) and `screenshots.json` (new) record the capture as `real: true` with `input_constructed: true` together with the session fixture, generation command, selectors, assertions and sha256. README version lines synced to 0.1.14; `src/version.ts` bumped with `package.json`. Generated banner/flow/demo images stay in docs/assets as illustrative mockups. No code/API change.

## [0.1.13] - 2026-12-13

### Fixed

- Docs: removed a duplicated compatibility section and a reference to a non-existent `docs/compatibility.md` (five-language parity).

## [0.1.12] - 2026-12-13

### Changed

- Docs structure: added the canonical PerryLink family table where missing, made relative image URLs absolute (raw.githubusercontent.com), and added a compatibility section where absent. No code/API change.

## [0.1.11] - 2026-12-13

### Changed

- Image assets are now labelled as **Illustrative mockup** (frames rendered from real command output, not screenshots): README captions/alt text were corrected, and `capture.json`/`screenshots.json` record the illustrative flag. No code/API change.

## [0.1.10] - 2026-12-13

### Changed

- README language filenames switched from `README.<lang>.md` to `README-<lang>.md` so the npm package page selects `README.md` (npm takes the alphabetically last `README*` file). Five-language switch links, `package.json#files`, and packaging checks were updated accordingly. No code/API change.

## [0.1.9] - 2026-12-12

- Compatibility: verify against DeepSeek Harness 0.3.0-rc.1 and refresh the five-language README verification stamps; declared ranges are aligned to 0.3.0-rc.1 (engines.dsh/peers only gain >=0.3.0-0 <0.4.0-0 where the previous range did not already admit it).

## [0.1.8] - 2026-12-12

- Compatibility: verify against DeepSeek Harness 0.3.0-alpha.1 and refresh the five-language README verification stamps; declared ranges are aligned to 0.3.0-alpha.1 (engines.dsh/peers only gain >=0.3.0-0 <0.4.0-0 where the previous range did not already admit it).

## [0.1.7] - 2026-12-05

- Compatibility: declare DeepSeek Harness 0.2.3-alpha.4 support (>=0.2.3-0 <0.3.0-0 in engines.dsh and every @deepseek-ai/dsh-* peer range) and refresh README verification stamps.

## [0.1.6] - 2026-11-22

### Changed

- Marketplace display metadata: icon, localized title/description, author.

## [0.1.5] - 2026-11-22

- Compatibility: declare DeepSeek Harness 0.2.3-alpha.1 support (>=0.2.3-0 <0.3.0-0 in engines.dsh and every @deepseek-ai/dsh-* peer range) and refresh README verification stamps.

## [0.1.4] - 2026-11-18

### Added

- Deterministic 10-case synthetic reproducibility benchmark (`pnpm run
  bench:repro`). `bench/run-repro.mjs` materialises each recipe from
  `dsh-research-bench/data/repro` in a fresh temporary directory, initialises
  the declared git state (fixed identity `fixture@example.invalid`), records a
  manifest, applies the declared drift after the manifest, and checks the tree.
  It reports level accuracy, exact gap-set precision/recall, drift detection,
  exact drift findings and false positives in `bench/results-repro.json` /
  `bench/results-repro.md` (no timestamps). Expected levels and gap sets are
  hand-authored from the recipe, not fitted to plugin output.
- Committed benchmark results: `bench/results-repro.json` and
  `bench/results-repro.md` (10/10 cases passed; gap precision/recall 1.000;
  drift detection 3/3; no false positives 7/7).

## [0.1.3] - 2026-11-08

### Added

- Deterministic 10-project reproducibility benchmark (`pnpm run bench:repro`): level accuracy 10/10, gap precision/recall 1.00, drift detection 3/3, no false drift on 7/7 clean cases. Git is a hard prerequisite (exit 2 without it).

## [0.1.2] - 2026-11-08

### Changed

- Security and third-party notices added; author metadata corrected. No runtime changes.

## [0.1.1] - 2026-11-08

### Fixed

- Canonicalise the scan root and ignored paths with native `realpath` and
  compare them case-insensitively on Windows, so the tool's own record store is
  excluded even when the workspace is reached through `/var` (macOS) or an
  8.3/short path (Windows).
- `repro_check` resolves a saved manifest through `realpath` and rejects a
  symlink that escapes the workspace (`PATH_ESCAPE`).
- Malformed saved manifests (invalid JSON, `null`, or missing required arrays)
  return `INVALID_MANIFEST` instead of throwing a `SyntaxError`/`TypeError`.
- `repro_card` validates its manifest/drift inputs (including `null` and each
  drift finding's expected/actual fields) and returns `INVALID_MANIFEST`/
  `INVALID_INPUT` rather than crashing on malformed JSON.
- The symlink-skipping test now creates a real symlink and asserts that it is
  skipped (the previous assertion was unconditional `|| true`).
- `package.json`, `jsconfig.json` and `tsconfig*.json` are no longer classified
  as input data; a Node project therefore no longer suppresses the `no_data`
  gap with its build configuration.
- The `no_seed` gap now recognizes lowercase `.r` (and `.Rmd`/`.qmd`) scripts;
  it previously matched only `.py` and uppercase `.R`.
- Exclude the configured record store from the scan when it is inside the
  project (the default `.repro-audit/` is also in the skip list); previously a
  second manifest/drift check hashed its own records as added data.
- Disable repository-local fsmonitor hooks for the read-only `git` calls: a
  repository can configure `core.fsmonitor` to an executable, which `git status`
  would run. `GIT_OPTIONAL_LOCKS=0` also keeps `git status` from refreshing the
  index. A regression test asserts the hook is not executed.
- Strip inherited `GIT_*` variables before spawning git, so `GIT_DIR`/
  `GIT_WORK_TREE` from the host cannot redirect the evidence to another
  repository; covered by a regression test.

### Changed

- Test count is now 24; the README and evaluation notes list the new failure
  branches.

## [0.1.0] - 2026-11-08

First release: reproducibility evidence and drift detection.

### Added

- `repro_manifest`: bounded, read-only scan recording git commit/dirty state,
  lockfiles, environment pins, data/figure/notebook hashes, seed literals and
  runnable commands, plus gap severities and a reproducibility level.
- `repro_check`: re-scan and compare — changed, missing and added artifacts —
  with the level downgraded when recorded evidence no longer matches.
- `repro_card`: Markdown report card + SARIF 2.1.0.
- REP v1 integration: the manifest's artifacts are written as a valid
  `ResearchRecord` with `Artifact` rows (code/env/data/seed/command/figure/
  notebook) and the manifest itself alongside it.
- Path containment, symlink skipping, file/depth/hash caps; `git` only via
  fixed read-only arguments with a timeout.
- 17 tests; manual scenario matrix in the README.

### Notes

- Metadata-level audit only: a manifest proves bytes existed, not that the
  analysis is correct or that its command reproduces the figures.
