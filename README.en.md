<div align="center">

<img src="https://raw.githubusercontent.com/PerryLink/dsh-repro-audit/main/docs/assets/dsh-repro-audit-tool-card-2026-12-13.png" width="100%" alt="dsh-repro-audit real tool-result card: the repro_card call expanded in the DeepSeek Harness Web UI, showing its input arguments and the tool's genuine output">

<sub>Real screenshot (2026-12-13, DSH <code>dsh-v0.3.0-rc.1</code>): the Web UI rendering of the <code>repro_card</code> tool result — the input is this repository itself (read-only bounded scan, record store under /tmp), and the output is the tool's genuine report card: level partial, 19 artifacts, the no_environment gap, the git commit and hash table, plus the same turn's clean repro_check drift report. The session is a fixture built from the real tool output and loaded by the host, not a mockup.</sub>

# dsh-repro-audit

当前版本 `0.1.19`。

**Would someone else be able to reproduce this analysis — and has anything drifted since you recorded it?**

*A bounded, read-only scan that records the commit, lockfiles, environment, data hashes, figures, seeds and run commands; a drift check against that record; and a report card you can hand to a reviewer. It also archives dependency lockfiles and real offline-installable package files so work can continue without a network.*

[简体中文](README.md) · Chinese is the default README (GitHub repository home and npm package page)

[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24.9-brightgreen.svg)]()

</div>

---

## What it does

- **`repro_manifest`** scans a workspace project and records: git commit + dirty state, dependency lockfiles, environment pins (`.nvmrc`, `.python-version`, `pyproject.toml`, Dockerfile…), input-data hashes, figure hashes, notebooks, explicit random seeds (`random_state`, `np.random.seed`, `set.seed`, `torch.manual_seed`…) and runnable commands (package.json scripts, Makefile targets, `run`/`reproduce`/`analysis` entry scripts).
- **`repro_check`** re-scans and compares: an artifact that **changed** or **disappeared** is a finding — so a data file edited after the manifest is caught.
- **`repro_card`** renders the evidence as Markdown + SARIF 2.1.0, with every gap, its severity and a concrete suggestion.
- **`dep_archive`** copies a project's dependency lockfiles into a unified archive root (never moving the originals), parses package names/versions, and rebuilds `index.jsonl` for offline lookup. A successful install command is auto-archived via the `tools/result` event; `autoArchive` also triggers a real package vault when enabled.
- **`dep_index`** queries `index.jsonl` by package name or ecosystem so offline development can reuse dependencies already downloaded by the AI instead of guessing versions or fetching again. When an index exists, a system-prompt section advertises it to the agent and renders the deduplicated dependencies as a Markdown table (name / version / ecosystem / source; the remaining count is reported when truncated to 40 rows).
- **`dep_backfill`** replays install commands recorded in DSH session logs (`$DSH_HOME/sessions/**/session.v*.jsonl.zstd`), locates their working directories, and copies any lockfile found there into the archive — recovering dependencies installed in another directory or session after the fact.
- **`dep_vault`** verifies and downloads the real package files referenced by an archived lockfile (using its `integrity` hashes), builds a standard npm `cacache` and Python wheelhouse, and writes `OFFLINE-INSTALL.md` so an offline machine can reinstall the same set with one command. Packages without an integrity hash, or failing verification, are skipped and reported rather than stored.
- **Settings page** (`/api/repro-audit/*`): the web client ships a Dependency Archive settings page backed by five host routes for live state, validated config edits, manual archiving and session-log backfill. The index is deduplicated by ecosystem + package name + version while retaining the raw row count; the table supports fuzzy search across name, version, ecosystem, source and project, 10-row paging with "Load more", and a Project column showing the live DSH session title plus a short code (auto-scrolling when long, pause on hover, click to copy the full title and session id). When a running host has not loaded the full-index endpoint yet, the page degrades to client-side filtering and paging with a restart hint. Config changes refresh the system-prompt index immediately.

Levels: `reproducible` (no error/warning gap), `partial` (warnings only), `not_reproducible` (any error gap or drift), `unknown` (reserved).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/PerryLink/dsh-repro-audit/main/docs/assets/dsh-repro-audit-flow-v5-dark.svg">
  <img src="https://raw.githubusercontent.com/PerryLink/dsh-repro-audit/main/docs/assets/dsh-repro-audit-flow-v5-light.svg" width="100%" alt="dsh-repro-audit structure: a read-only bounded scan collects git commit and dirty state, lockfiles, environment pins, data and figure hashes, seeds and run commands; the manifest records artifacts and gaps and derives a level; a re-scan compares against the manifest for changed, missing or added artifacts and renders a Markdown + SARIF report card; the verdict stays with the reviewer">
</picture>

*Structure: scan → record → check; `gaps[]` and `level` are the two outputs, and a changed or missing artifact is a drift finding rather than a failure of the analysis. The token labels inside the diagram are the real tool, gap and field names, so the same picture serves both languages.*

## What it does not do

- **No execution.** Project code is never run; the only subprocesses are `git rev-parse` and `git status`, with a timeout and no shell.
- **No execution, no build of project code.** It does not run the project's code, install dependencies into the project, or reproduce figures. The only downloads are the real package files for an offline vault, verified against lockfile `integrity` hashes and written to the archive root, never to the source project.
- **No truth claim.** A manifest proves these bytes existed; it does not prove the analysis is correct or complete.
- **No standalone UI.** Tools return JSON + Markdown + SARIF; the only UI is the host's Dependency Archive settings page.

## Gap codes

| Code | Severity | Meaning |
|---|---|---|
| `no_git_commit` | error | not a git repo, or no commit |
| `no_lockfile` | error | no dependency lockfile recorded |
| `no_run_command` | error | no entry point found |
| `dirty_worktree` | warning | uncommitted changes; the commit does not describe the files |
| `no_seed` | warning | scripts exist but no seed literal was found |
| `no_data` | warning | no input data file in the project |
| `no_environment` | warning | no runtime/environment pin |
| `unhashed_data` | warning | a data file exceeded the hash cap |
| `no_figures` | info | no figure/table output |
| `scan_truncated` | warning | the file cap was reached |

Error gaps make the level `not_reproducible`; warnings make it `partial`.

## Tools

### `repro_manifest`

`{ path? }` → `{ ok, manifest, recordPath }`. The record is a valid REP `ResearchRecord` whose `artifacts` are the code/env/data/seed/command/figure/notebook evidence.

### `repro_check`

`{ manifest | manifestPath, path? }` → `{ ok, drift }`. `manifestPath` is workspace-relative; `path` is the project to re-scan (defaults to the workspace root).

### `repro_card`

`{ manifest, drift? }` → `{ ok, markdown, sarif }`.

### `dep_archive`

`{ path?, projectLabel? }` → `{ ok, result, error }`. `path` is a workspace-relative project directory (defaults to the workspace root); `projectLabel` tags indexed entries by project. `result` contains the archived lockfile list, total dependency count and `index.jsonl` path.

### `dep_index`

`{ name?, ecosystem?, limit? }` → `{ ok, result, error }`. `name` is a case-insensitive substring; `ecosystem` restricts to `npm`/`pnpm`/`yarn`/`bun`/`python`/`rust`/`go`/`php`/`ruby`/`r`/`unknown`; `limit` defaults to 200.

### `dep_backfill`

`{ days? }` → `{ ok, result, error }`. Replays install commands from retained DSH session logs; `days` limits the lookback window. Returns scanned session count, installs found, archived directories, lockfiles and any errors. Never executes commands or modifies original directories.

### `dep_vault`

`{ lockfile?, maxPackages? }` → `{ ok, result, error }`. `lockfile` is the filename of an archived lockfile inside the archive root (omit to use the most recently archived one); `maxPackages` defaults to 2000, cap 2000. Results include the vault path, npm/Python subdirectories, package count, bytes, offline install command and warnings (verification failures or missing `integrity`). Artifacts are written to `<name>-packages/` beside the lockfile (`npm/` + `cacache` for npm, `pip/` wheelhouse for Python) without modifying the source project.

### Settings page & host routes

The web client plugin mounts a Dependency Archive settings page (live config forms, manual archive triggers, browsable dependency-index table) on five exact routes registered via `connection.fetch.register`:

| Route | Purpose |
|---|---|
| `GET /api/repro-audit/state` | resolved config, archive root/index path, index summary and dependency rows |
| `POST /api/repro-audit/entries` | fuzzy-filtered, paginated rows from the full deduplicated index |
| `POST /api/repro-audit/config` | persist validated config via `configEditor.edit` |
| `POST /api/repro-audit/archive` | manually archive and index a project |
| `POST /api/repro-audit/backfill` | replay install commands from DSH session logs to backfill the archive |

### Error codes

`INVALID_INPUT` · `NOT_FOUND` · `PATH_ESCAPE` · `NOT_A_DIRECTORY` · `INVALID_MANIFEST` · `STORE_ERROR`

## Compatibility & install

| | |
|---|---|
| DeepSeek Harness | **`dsh-v0.3.0-rc.4`** (verified 2026-12-18); peer `>=0.1.2-rc.1 <0.2.0 \|\| >=0.1.5-alpha.1 <0.2.0 \|\| >=0.1.6-0 <0.2.0 \|\| >=0.1.7-0 <0.2.0 \|\| >=0.2.0-0 <0.4.0-0 \|\| >=0.2.1-0 <0.4.0-0 \|\| >=0.2.2-0 <0.4.0-0 \|\| >=0.2.3-0 <0.4.0-0 \|\| >=0.3.0-0 <0.4.0-0` |
| Node | `^22.19.0 \|\| >=24.9.0` (tested `24.22.1`), ESM only |
| Peers | `dsh-research-core ^0.1.0`, `@deepseek-ai/cordis ^4.0.5-alpha.1 \|\| ~4.2.0-alpha.3`, `@deepseek-ai/dsh-tools`, `@deepseek-ai/schemastery ^3.18.5-alpha.1 \|\| ~3.20.0-alpha.3` |
| Runtime dependencies | **zero** |

```sh
dsh plugin --profile <name> add dsh-research-core dsh-repro-audit
dsh --profile <name> --dump-config | grep dsh-repro-audit
```

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `true` | `false` mounts nothing |
| `root` | `.repro-audit` | manifest + record root |
| `workspaceRoot` | `process.cwd()` | project paths must resolve inside it |
| `maxFiles` | `2000` | files visited per scan (over-limit reported) |
| `maxDepth` | `6` | directory depth |
| `maxFileBytes` | `8388608` | per-file hash cap (larger data is recorded unhashed + gap) |
| `archiveRoot` | `dependencies` | unified root for archived dependency lockfiles + `index.jsonl` (resolved relative to `root`) |
| `autoArchive` | `true` | auto-archive lockfiles after a successful install command |
| `autoArchivePrompt` | `true` | advertise the dependency index in the system prompt when it exists |
| `sessionPromptName` | `dependency-index` | section name of the injected system-prompt hint |
| `offlineVault` | `true` | automatically download and cache real package files after archiving (set `false` to disable) |
| `offlineVaultMaxPackages` | `2000` | per-lockfile package cap for automatic vault downloads; explicit `dep_vault` calls use the same default/cap |

Ignored directories: `.git`, `node_modules`, `.venv`, `dist`, `build`, `target`, `__pycache__`, `coverage`, `.next`, caches, `.repro-audit`, plus the configured store root when it is inside the project.

The settings page may write `enabled`, `root`, `workspaceRoot`, `maxFiles`, `maxDepth`, `maxFileBytes`, `archiveRoot`, `autoArchive`, `autoArchivePrompt` and `sessionPromptName`; `offlineVault` and `offlineVaultMaxPackages` are configured through `cordis.patch.yml` or profile config.

## Security boundaries

- The project is read-only; records go under `root`. A store that lives inside
  the scanned tree (the default `.repro-audit/`) is excluded from the scan, so
  the manifest cannot include its own records.
- Symlinks inside the project are reported and skipped, never followed.
- The offline vault only downloads packages whose lockfile entry carries an `integrity` hash, verifies every download, and deletes any file that fails verification; no package code is executed and the source project is never modified.
- Session-log backfill reads compressed `$DSH_HOME/sessions` logs with bounded file count, file size and recursion depth; it never executes commands or writes to the original directories.
- Config writes from the settings page are validated against the known schema keys before persistence; invalid values fail loudly with a readable error.
- Hash caps prevent memory blow-ups; the file cap is reported, not ignored.
- `git` runs with fixed read-only arguments, a 5 s timeout and `windowsHide`; no shell.
  Repository-local fsmonitor hooks are disabled (`-c core.fsmonitor=false`) and
  `GIT_OPTIONAL_LOCKS=0` keeps `git status` from refreshing/writing the index;
  inherited `GIT_*` variables are stripped so `git -C <root>` cannot be
  redirected to another repository.

## Evaluation

The README hero is now a **real tool-result-card screenshot**, `docs/assets/dsh-repro-audit-tool-card-2026-12-13.png`: the tool's genuine output was turned by `make-session.mjs` into a host-validated v4 session fixture, rendered by the DSH dsh-v0.3.0-rc.1 Web UI in an isolated `DSH_HOME`, and captured with Playwright (2026-12-13; this repository ships no `samples/quickstart`, so each capture records where its input comes from under `input_constructed`/`input_note` in `capture.json` and in the batch `spec-<repo>.json`; capture pipeline: [`00-live/fleet-2026-12-13/assets/toolview-capture/README.md`](https://github.com/PerryLink/deepseek-community-hub/blob/main/00-live/fleet-2026-12-13/assets/toolview-capture/README.md)). The generated older hero, flow and demo images stay in `docs/assets/` for external links and remain illustrative mockups.

![dsh-repro-audit benchmark: a real run over the frozen 10-case synthetic reproducibility dataset — 10/10 cases pass, level accuracy 10/10, gap precision and recall 1.000, drift detection and exact drift finding 3/3](https://raw.githubusercontent.com/PerryLink/dsh-repro-audit/main/docs/assets/dsh-repro-audit-demo.gif)

*Illustrative mockup — frames rendered from the real command output; not a screenshot.*

*Animated: the benchmark adapter's real stdout — one fresh `mkdtemp` per recipe case, isolated git fixtures, drift applied after the manifest, no network (re-run 2026-11-21).*

**62 tests**: dependency archiving & indexing (lockfile parsing incl. pnpm v9 quoted keys/peer suffixes, install-command detection, archive + index build, deduplication, offline lookup and session prompt table, live session-title resolution and fallback, host API contract, UTF-8 Chinese install guide title), session-log backfill (zstd log parsing, install-command detection, absolute working-directory archiving), offline vault (npm tarball + Python wheel extraction from integrity, npm cache + wheelhouse layout, install guide, verification failure and missing-integrity skip), scanning (lockfiles/data/figures/seeds/commands/runtimes, `node_modules` skipped, symlinks skipped but reported, project config not counted as data, lowercase `.r` scripts, file cap, own store excluded (including through symlinked/short workspace paths), fsmonitor hook not executed, inherited GIT_* ignored), manifest levels (clean → reproducible, no seed → partial, no git → not_reproducible, dirty → partial, empty project gap set), drift (changed data + missing figure, clean re-check), runtime (valid REP record, inline manifest, saved manifest with project path, malformed saved manifests rejected with `INVALID_MANIFEST`, symlinked manifest escape rejected, path escape), tools (schemas, manifest→check→card end-to-end, failure branch, malformed card input), package contract.

### Synthetic reproducibility benchmark

A separate **10-case, deterministic synthetic benchmark** (dataset `repro` v0.1.0) lives in the sibling `dsh-research-bench` repository under `data/repro`; it is not vendored into this package. Each case is a **recipe** — a relative-path→content file map, a git mode (`none`, `commit`, `dirty`, `commit-then-modify`) and a drift operation (`none`, `modify:<path>`, `delete:<path>`). The adapter materialises the recipe in a fresh `mkdtemp`, records a manifest with `ReproAuditRuntime.manifest`, applies the drift to the tree, then calls `ReproAuditRuntime.check`. Expected levels and gap-code sets are hand-authored from the recipe and the documented gap rules; the adapter never derives an expected value from plugin output.

Coverage: 1 complete clean project; 2 evidence gaps (missing seed, missing lockfile); 2 runtime gaps (no run command, no env pin); 2 git gaps (no repository, dirty worktree); 3 drift cases (recorded data modified, recorded data deleted, recorded lockfile modified). The missing-seed fixture also carries a tracked edit after the commit, so it exercises two warnings at once. All four git modes and all three drift modes are represented.

Measured with the commands below (Node 24.22.1, git 2.43.0):

| Metric | Result |
|---|---:|
| Level accuracy (manifest, record time) | 10/10 (100%) |
| Gap precision / recall (micro, exact code sets) | 1.000 / 1.000 |
| Exact gap-set match | 10/10 |
| Drift detection (findings non-empty) | 3/3 |
| Exact drift finding (status + path) | 3/3 |
| No false positives on clean cases | 7/7 |
| Cases passed | 10/10 |

```sh
pnpm run build
pnpm run bench:repro        # reads ../dsh-research-bench/data/repro (BENCH_DIR / --data override)
```

It writes `bench/results-repro.json` and `bench/results-repro.md` (no timestamps; re-running on the same dataset is byte-identical). Git is a hard prerequisite: the adapter exits with code 2 if `git` is not on `PATH`. Fixture repositories use the fixed identity `fixture@example.invalid`, an empty global git config and a temporary store outside the project, so host git settings and the recorded store cannot change the labels.

Unit-test sample matrix (the same scenarios are also covered by unit tests):

| Scenario | Expected | Covered |
|---|---|---|
| complete project, clean tree | `reproducible`, 0 gaps | test + benchmark |
| no seed | `partial`, `no_seed` | test + benchmark |
| no git | `not_reproducible`, `no_git_commit` | test + benchmark |
| uncommitted change | `partial`, `dirty_worktree` | test + benchmark |
| data edited after manifest | drift `changed`, `not_reproducible` | test + benchmark |
| figure deleted | drift `missing` | test |
| data deleted after manifest | drift `missing`, `not_reproducible` | benchmark |
| lockfile edited after manifest | drift `changed`, `not_reproducible` | benchmark |
| just-recorded manifest | drift empty | test + benchmark |

## Known limitations (v0.1)

- Metadata-level only: it does not verify that the recorded command actually reproduces the figures.
- Seeds are found by literal patterns; seeds injected via config files or environment variables are missed.
- Figures are hashed but not linked to the script that produced them (no provenance graph yet).
- Large data files are recorded unhashed (with a gap) rather than streamed.
- No `.gitignore` awareness: ignored-but-present files are still hashed if they are data/figure/extensions.
- The repro benchmark is synthetic and small (10 recipe cases): it measures scanner-level gap and drift rules, not real-world reproducibility. A 1.0 score is a regression baseline, not an unbiased estimate of accuracy on real repositories.
- The benchmark needs `git`; on a machine without it `bench:repro` exits with code 2 and writes no results.
- The offline vault only covers packages whose lockfile entries provide an `integrity` hash; packages without one are skipped and reported.

## License

Apache-2.0. No third-party runtime code.

## Family & thanks

<details>
<summary>Expand all plugins</summary>

| Plugin | Status |
|---|---|
| **[dsh-aqua-input-check](https://github.com/PerryLink/dsh-aqua-input-check)** |  |
| **[dsh-archive-check](https://github.com/PerryLink/dsh-archive-check)** |  |
| **[dsh-auto-review](https://github.com/PerryLink/dsh-auto-review)** |  |
| **[dsh-autotier](https://github.com/PerryLink/dsh-autotier)** | 🧊 FROZEN — see the repo README |
| **[dsh-background-agents](https://github.com/PerryLink/dsh-background-agents)** | 🚫 RETIRED — see the repo README |
| **[dsh-bid-ca-precheck](https://github.com/PerryLink/dsh-bid-ca-precheck)** |  |
| **[dsh-bid-qual-check](https://github.com/PerryLink/dsh-bid-qual-check)** |  |
| **[dsh-budget](https://github.com/PerryLink/dsh-budget)** | 🧊 FROZEN — see the repo README |
| **[dsh-cert-mcp](https://github.com/PerryLink/dsh-cert-mcp)** | 🧊 FROZEN — see the repo README |
| **[dsh-check-pack](https://github.com/PerryLink/dsh-check-pack)** |  |
| **[dsh-checkpoint-rewind](https://github.com/PerryLink/dsh-checkpoint-rewind)** |  |
| **[dsh-claude-move](https://github.com/PerryLink/dsh-claude-move)** | 🧊 FROZEN — see the repo README |
| **[dsh-click](https://github.com/PerryLink/dsh-click)** |  |
| **[dsh-clinic](https://github.com/PerryLink/dsh-clinic)** |  |
| **[dsh-codemod](https://github.com/PerryLink/dsh-codemod)** |  |
| **[dsh-community-bench](https://github.com/PerryLink/dsh-community-bench)** | 🧊 FROZEN — see the repo README |
| **[dsh-composer-history](https://github.com/PerryLink/dsh-composer-history)** |  |
| **[dsh-contract-stance](https://github.com/PerryLink/dsh-contract-stance)** |  |
| **[dsh-customs-doc-check](https://github.com/PerryLink/dsh-customs-doc-check)** |  |
| **[dsh-data-quality](https://github.com/PerryLink/dsh-data-quality)** |  |
| **[dsh-defend](https://github.com/PerryLink/dsh-defend)** | 🧊 FROZEN — see the repo README |
| **[dsh-demurrage-ledger](https://github.com/PerryLink/dsh-demurrage-ledger)** |  |
| **[dsh-dida](https://github.com/PerryLink/dsh-dida)** |  |
| **[dsh-doublecheck](https://github.com/PerryLink/dsh-doublecheck)** |  |
| **[dsh-draw](https://github.com/PerryLink/dsh-draw)** | 🧊 FROZEN — see the repo README |
| **[dsh-drill-script-check](https://github.com/PerryLink/dsh-drill-script-check)** |  |
| **[dsh-eia-guide-check](https://github.com/PerryLink/dsh-eia-guide-check)** |  |
| **[dsh-emergency-plan](https://github.com/PerryLink/dsh-emergency-plan)** |  |
| **[dsh-essay-rubric-check](https://github.com/PerryLink/dsh-essay-rubric-check)** |  |
| **[dsh-evidence-check](https://github.com/PerryLink/dsh-evidence-check)** |  |
| **[dsh-export-ctl-check](https://github.com/PerryLink/dsh-export-ctl-check)** |  |
| **[dsh-fast](https://github.com/PerryLink/dsh-fast)** |  |
| **[dsh-fmea-table-check](https://github.com/PerryLink/dsh-fmea-table-check)** |  |
| **[dsh-forecast-penalty](https://github.com/PerryLink/dsh-forecast-penalty)** |  |
| **[dsh-fund-research](https://github.com/PerryLink/dsh-fund-research)** |  |
| **[dsh-github-bot](https://github.com/PerryLink/dsh-github-bot)** |  |
| **[dsh-gongwen-flow-check](https://github.com/PerryLink/dsh-gongwen-flow-check)** |  |
| **[dsh-gongwen-word-check](https://github.com/PerryLink/dsh-gongwen-word-check)** |  |
| **[dsh-guard-plan-qc](https://github.com/PerryLink/dsh-guard-plan-qc)** |  |
| **[dsh-hazchem-check](https://github.com/PerryLink/dsh-hazchem-check)** |  |
| **[dsh-hazplan-check](https://github.com/PerryLink/dsh-hazplan-check)** |  |
| **[dsh-hidden-risk-map](https://github.com/PerryLink/dsh-hidden-risk-map)** |  |
| **[dsh-hs-classify](https://github.com/PerryLink/dsh-hs-classify)** |  |
| **[dsh-icd-rule-check](https://github.com/PerryLink/dsh-icd-rule-check)** |  |
| **[dsh-industry-research](https://github.com/PerryLink/dsh-industry-research)** |  |
| **[dsh-lawcite-adapter](https://github.com/PerryLink/dsh-lawcite-adapter)** |  |
| **[dsh-laya](https://github.com/PerryLink/dsh-laya)** |  |
| **[dsh-lc-doc-check](https://github.com/PerryLink/dsh-lc-doc-check)** |  |
| **[dsh-learning-gap-check](https://github.com/PerryLink/dsh-learning-gap-check)** |  |
| **[dsh-library](https://github.com/PerryLink/dsh-library)** |  |
| **[dsh-local-ai](https://github.com/PerryLink/dsh-local-ai)** |  |
| **[dsh-lsp-actions](https://github.com/PerryLink/dsh-lsp-actions)** |  |
| **[dsh-mask](https://github.com/PerryLink/dsh-mask)** |  |
| **[dsh-mcp-panel](https://github.com/PerryLink/dsh-mcp-panel)** |  |
| **[dsh-medrec-qc](https://github.com/PerryLink/dsh-medrec-qc)** |  |
| **[dsh-memento](https://github.com/PerryLink/dsh-memento)** |  |
| **[dsh-nsfc-form-check](https://github.com/PerryLink/dsh-nsfc-form-check)** |  |
| **[dsh-nurse-record-check](https://github.com/PerryLink/dsh-nurse-record-check)** |  |
| **[dsh-observe](https://github.com/PerryLink/dsh-observe)** |  |
| **[dsh-origin-rvc-check](https://github.com/PerryLink/dsh-origin-rvc-check)** |  |
| **[dsh-ota-review-check](https://github.com/PerryLink/dsh-ota-review-check)** |  |
| **[dsh-output-styles](https://github.com/PerryLink/dsh-output-styles)** |  |
| **[dsh-paper-doc-adapter](https://github.com/PerryLink/dsh-paper-doc-adapter)** |  |
| **[dsh-param-repair](https://github.com/PerryLink/dsh-param-repair)** |  |
| **[dsh-permission-rules](https://github.com/PerryLink/dsh-permission-rules)** |  |
| **[dsh-permit-report-check](https://github.com/PerryLink/dsh-permit-report-check)** |  |
| **[dsh-phocinae](https://github.com/PerryLink/dsh-phocinae)** |  |
| **[dsh-phone-inbox](https://github.com/PerryLink/dsh-phone-inbox)** |  |
| **[dsh-pipeline-check](https://github.com/PerryLink/dsh-pipeline-check)** |  |
| **[dsh-pleading-draft](https://github.com/PerryLink/dsh-pleading-draft)** |  |
| **[dsh-policy-brief-draft](https://github.com/PerryLink/dsh-policy-brief-draft)** |  |
| **[dsh-power-loss-split](https://github.com/PerryLink/dsh-power-loss-split)** |  |
| **[dsh-power-ticket-check](https://github.com/PerryLink/dsh-power-ticket-check)** |  |
| **[dsh-ppap-check](https://github.com/PerryLink/dsh-ppap-check)** |  |
| **[dsh-primer](https://github.com/PerryLink/dsh-primer)** |  |
| **[dsh-protest-deadline](https://github.com/PerryLink/dsh-protest-deadline)** |  |
| **[dsh-railway-window](https://github.com/PerryLink/dsh-railway-window)** |  |
| **[dsh-reach](https://github.com/PerryLink/dsh-reach)** | 🧊 FROZEN — see the repo README |
| **[dsh-repair-order-qc](https://github.com/PerryLink/dsh-repair-order-qc)** |  |
| **[dsh-research-report](https://github.com/PerryLink/dsh-research-report)** |  |
| **[dsh-review-reply-check](https://github.com/PerryLink/dsh-review-reply-check)** |  |
| **[dsh-rulefile-check](https://github.com/PerryLink/dsh-rulefile-check)** |  |
| **[dsh-safety-brief-check](https://github.com/PerryLink/dsh-safety-brief-check)** |  |
| **[dsh-scaffold](https://github.com/PerryLink/dsh-scaffold)** |  |
| **[dsh-score](https://github.com/PerryLink/dsh-score)** |  |
| **[dsh-security-pack](https://github.com/PerryLink/dsh-security-pack)** |  |
| **[dsh-session-pin](https://github.com/PerryLink/dsh-session-pin)** | 🚫 RETIRED — see the repo README |
| **[dsh-session-sync](https://github.com/PerryLink/dsh-session-sync)** |  |
| **[dsh-site-log-check](https://github.com/PerryLink/dsh-site-log-check)** |  |
| **[dsh-soe-decision-check](https://github.com/PerryLink/dsh-soe-decision-check)** |  |
| **[dsh-soilwater-check](https://github.com/PerryLink/dsh-soilwater-check)** |  |
| **[dsh-sop-sync-check](https://github.com/PerryLink/dsh-sop-sync-check)** |  |
| **[dsh-spc-gbt-adapter](https://github.com/PerryLink/dsh-spc-gbt-adapter)** |  |
| **[dsh-talk](https://github.com/PerryLink/dsh-talk)** |  |
| **[dsh-team-rooms](https://github.com/PerryLink/dsh-team-rooms)** | 🚫 RETIRED — see the repo README |
| **[dsh-tender-extract](https://github.com/PerryLink/dsh-tender-extract)** |  |
| **[dsh-tender-matrix](https://github.com/PerryLink/dsh-tender-matrix)** |  |
| **[dsh-test-drive](https://github.com/PerryLink/dsh-test-drive)** |  |
| **[dsh-warranty-calc](https://github.com/PerryLink/dsh-warranty-calc)** |  |

</details>
