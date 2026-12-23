<div align="center">

<img src="https://raw.githubusercontent.com/PerryLink/dsh-repro-audit/main/docs/assets/dsh-repro-audit-tool-card-2026-12-13.png" width="100%" alt="dsh-repro-audit 真实工具结果卡片：DeepSeek Harness Web UI 中 repro_card 工具调用展开后的输入参数与工具真实返回的输出">

<sub>真实截图（2026-12-13，DSH <code>dsh-v0.3.0-rc.1</code>）：Web UI 对 <code>repro_card</code> 工具结果的真实渲染——输入就是本仓本身（只读、有界扫描，记录存 `/tmp`），输出是工具真实生成的报告卡：等级 partial、19 个 artifact、`no_environment` 缺口、git 提交与哈希清单，并附同轮 repro_check 的无漂移结论。会话由真实工具输出构造成 fixture 再交给宿主读取并渲染，非示意图。</sub>

# dsh-repro-audit

当前版本 `0.1.19`。

**别人能复现这项分析吗 —— 以及从你记录至今，有没有东西发生漂移？**

*有界、只读的扫描：记录 commit、lockfile、环境、数据哈希、图表、seed 与运行命令；对照这份记录做漂移检查；生成可直接交给评审的报告卡。*

*新增：自动归档 AI 下载的依赖、回溯历史事件补档，并备份真实离线安装包；会话开始时提示索引是否存在，断网时直接查索引、按一条命令重装同一批依赖。*

[English](README.en.md) · 本页为中文默认文档（GitHub 仓库首页与 npm 包页均默认展示中文）

[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24.9-brightgreen.svg)]()

</div>

---

## 它做什么

- **`repro_manifest`** 扫描工作区中的一个项目并记录：git commit + 工作区脏状态、依赖 lockfile、环境版本固定（`.nvmrc`、`.python-version`、`pyproject.toml`、Dockerfile……）、输入数据哈希、图表哈希、notebook、显式随机种子（`random_state`、`np.random.seed`、`set.seed`、`torch.manual_seed`……）以及可运行命令（package.json scripts、Makefile targets、`run`/`reproduce`/`analysis` 入口脚本）。
- **`repro_check`** 重新扫描并对比：**发生变化**或**消失**的产物都会成为一项发现 —— 因此清单生成后被修改过的数据文件也能被抓住。
- **`repro_card`** 把证据渲染为 Markdown + SARIF 2.1.0，逐项列出缺口、严重级别和具体建议。
- **`dep_archive`** 把项目中的 lockfile 复制到统一归档目录（只拷贝、不搬走原件），解析包名与版本，重建 `index.jsonl` 离线索引。AI 成功执行依赖安装命令（`npm install`、`pip install`、`cargo add` 等）后会自动触发归档；开启 `offlineVault` 时还会顺带备份真实安装包。
- **`dep_index`** 按包名或生态查询离线索引，离线环境下无需联网即可确认已有依赖及版本；索引存在时会在会话系统提示中自动告知 AI，并以 Markdown 表格列出去重后的依赖（名称 / 版本 / 生态 / 来源；超过 40 条时标明截断余量，可用 `dep_index` 查全量）。
- **`dep_backfill`** 从 DSH 会话日志（`$DSH_HOME/sessions/**/session.v*.jsonl.zstd`）回放历史安装命令，定位其工作目录并把其中的 lockfile 补拷一份到归档目录，找回那些在别的目录或会话里下载、事后才想起要归档的依赖。
- **`dep_vault`** 从归档的 lockfile 按 `integrity` 校验并下载真实包文件，在本机建好标准 npm `cacache` 缓存与 Python wheelhouse；生成 `OFFLINE-INSTALL.md`，让断网环境能用一条命令重装同一批依赖。缺失 integrity 或校验不通过的包会被跳过并报告，绝不落盘。
- **设置页**：Web 端提供「依赖归档」设置页，通过 `/api/repro-audit/*` 宿主路由展示实时配置、保存校验后的配置、手动触发归档与浏览依赖索引表。索引按「生态 + 包名 + 版本」去重后展示并同时保留原始行数；支持按名称/版本/生态/来源/项目模糊搜索、每页 10 条与「加载更多」、项目列显示 DSH 实时会话名称 + 短码（过长自动滚动、悬停暂停、点击复制完整名称与会话 ID）；当运行中的宿主尚未加载全量索引接口时，自动降级为客户端过滤分页并提示重启 DSH。配置变更后会话系统提示中的索引会立即刷新。

级别：`reproducible`（没有 error/warning 级缺口）、`partial`（只有 warning）、`not_reproducible`（存在任何 error 级缺口或漂移）、`unknown`（保留）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/PerryLink/dsh-repro-audit/main/docs/assets/dsh-repro-audit-flow-v5-dark.svg">
  <img src="https://raw.githubusercontent.com/PerryLink/dsh-repro-audit/main/docs/assets/dsh-repro-audit-flow-v5-light.svg" width="100%" alt="dsh-repro-audit 结构图：有界只读扫描收集 git commit 与脏状态、lockfile、环境钉、数据与图表哈希、seed 与运行命令；清单记录产物与缺口并推导级别；重新扫描后与清单比对，抓出变化、缺失或新增的产物，渲染为 Markdown + SARIF 报告卡；结论留给审阅人">
</picture>

*结构：扫描 → 记录 → 核对；`gaps[]` 与 `level` 是两条输出，产物变化或缺失属于漂移发现，而不是分析失败。图内只有工具名、缺口代码与字段名，中英双语共用同一张结构图。*

## 它不做什么

- **不执行代码。** 绝不运行项目代码；唯一的子进程是 `git rev-parse` 和 `git status`，带超时且不经 shell。
- **不执行项目代码、不替项目构建。** 它不运行项目代码、不向源项目安装依赖，也不复现图表。唯一的下载行为是为离线仓库按 lockfile 的 `integrity` 校验并拉取真实包文件，且只写入归档目录，绝不改动源项目。
- **不声称结论为真。** 清单只能证明这些字节曾经存在，不能证明分析正确或完整。
- **没有独立 UI。** 工具输出 JSON、Markdown 与 SARIF；界面只有宿主提供的「依赖归档」设置页。

## 缺口代码

| 代码 | 严重级别 | 含义 |
|---|---|---|
| `no_git_commit` | error | 不是 git 仓库，或没有任何 commit |
| `no_lockfile` | error | 未记录依赖 lockfile |
| `no_run_command` | error | 未找到入口 |
| `dirty_worktree` | warning | 存在未提交的改动；commit 无法描述这些文件 |
| `no_seed` | warning | 存在脚本，但未找到 seed 字面量 |
| `no_data` | warning | 项目中无输入数据文件 |
| `no_environment` | warning | 未固定运行时/环境 |
| `unhashed_data` | warning | 某个数据文件超出哈希上限 |
| `no_figures` | info | 没有图表/表格产物 |
| `scan_truncated` | warning | 达到文件数上限 |

error 级缺口会把级别降为 `not_reproducible`；warning 会把级别降为 `partial`。

## 工具

### `repro_manifest`

`{ path? }` → `{ ok, manifest, recordPath }`。该记录是一条合法的 REP `ResearchRecord`，其 `artifacts` 是代码/环境/数据/seed/命令/图表/notebook 证据。

### `repro_check`

`{ manifest | manifestPath, path? }` → `{ ok, drift }`。`manifestPath` 相对于工作区；`path` 是要重新扫描的项目（默认是工作区根目录）。

### `repro_card`

`{ manifest, drift? }` → `{ ok, markdown, sarif }`。

### `dep_archive`

`{ path?, projectLabel? }` → `{ ok, result, error }`。`path` 是工作区内项目目录（默认工作区根目录），`projectLabel` 是可选的项目标签。`result` 包含归档的 lockfile 列表、依赖条数和索引文件路径。

### `dep_index`

`{ name?, ecosystem?, limit? }` → `{ ok, result, error }`。`name` 是包名子串（不区分大小写），`ecosystem` 限定生态（npm/pnpm/yarn/bun/python/rust/go/php/ruby/r/unknown），`limit` 默认 200。

### `dep_backfill`

`{ days? }` → `{ ok, result, error }`。从保留的 DSH 会话日志中回放安装命令，`days` 可限定回溯天数。返回扫描会话数、发现的下载次数、归档目录数、lockfile 列表及错误列表；不执行任何命令，也不修改原目录。

### `dep_vault`

`{ lockfile?, maxPackages? }` → `{ ok, result, error }`。`lockfile` 是已归档 lockfile 的文件名（省略时按最近归档的取）；`maxPackages` 默认 2000，上限 2000。结果包含 vault 路径、npm/Python 子目录、包数量、字节数、离线安装命令与警告（含校验失败或缺 integrity 的包）。产物写在归档目录下的 `<name>-packages/`（npm 为 `npm/` + cacache，Python 为 `pip/` wheelhouse），不修改被归档的项目。

### 设置页与宿主路由

Web 端「依赖归档」设置页提供实时配置表单、手动归档触发与可浏览的依赖索引表，由 `connection.fetch.register` 注册的五个精确路由支撑：

| 路由 | 用途 |
|---|---|
| `GET /api/repro-audit/state` | 解析后的配置、归档根目录与索引路径、索引摘要与依赖行 |
| `POST /api/repro-audit/entries` | 按关键字模糊筛选、分页返回全量去重后的依赖行 |
| `POST /api/repro-audit/config` | 通过 `configEditor.edit` 保存校验后的配置 |
| `POST /api/repro-audit/archive` | 手动归档并建立某个项目的依赖索引 |
| `POST /api/repro-audit/backfill` | 从会话日志回溯补档历史依赖安装 |

### 错误码

`INVALID_INPUT` · `NOT_FOUND` · `PATH_ESCAPE` · `NOT_A_DIRECTORY` · `INVALID_MANIFEST` · `STORE_ERROR`

## 兼容性与安装

| | |
|---|---|
| DeepSeek Harness | **`dsh-v0.3.0-rc.4`**（2026-12-18 实测）；peer `>=0.1.2-rc.1 <0.2.0 \|\| >=0.1.5-alpha.1 <0.2.0 \|\| >=0.1.6-0 <0.2.0 \|\| >=0.1.7-0 <0.2.0 \|\| >=0.2.0-0 <0.4.0-0 \|\| >=0.2.1-0 <0.4.0-0 \|\| >=0.2.2-0 <0.4.0-0 \|\| >=0.2.3-0 <0.4.0-0 \|\| >=0.3.0-0 <0.4.0-0` |
| Node | `^22.19.0 \|\| >=24.9.0`（实测 `24.22.1`），仅 ESM |
| Peer 依赖 | `dsh-research-core ^0.1.0`、`@deepseek-ai/cordis ^4.0.5-alpha.1 \|\| ~4.2.0-alpha.3`、`@deepseek-ai/dsh-tools`、`@deepseek-ai/schemastery ^3.18.5-alpha.1 \|\| ~3.20.0-alpha.3` |
| 运行时依赖 | **零** |

```sh
dsh plugin --profile <name> add dsh-research-core dsh-repro-audit
dsh --profile <name> --dump-config | grep dsh-repro-audit
```

## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `true` | `false` 时不挂载任何内容 |
| `root` | `.repro-audit` | 清单与记录的根目录 |
| `workspaceRoot` | `process.cwd()` | 项目路径必须解析到该目录内 |
| `maxFiles` | `2000` | 每次扫描访问的文件数（超限会报告） |
| `maxDepth` | `6` | 目录深度 |
| `maxFileBytes` | `8388608` | 单文件哈希上限（更大的数据只记录为未哈希 + 缺口） |
| `archiveRoot` | `dependencies` | 依赖归档根目录（相对 `root`），索引写在其中 `index.jsonl` |
| `autoArchive` | `true` | 依赖安装命令成功后自动归档并建索引 |
| `autoArchivePrompt` | `true` | 在会话系统提示中告知依赖索引是否存在 |
| `sessionPromptName` | `dependency-index` | 依赖索引提示段的稳定名称 |
| `offlineVault` | `true` | 归档成功后自动按 lockfile 的 integrity 下载并缓存真实包文件（可改 `false` 关闭） |
| `offlineVaultMaxPackages` | `2000` | 自动下载的单次包数上限（防磁盘暴涨；`dep_vault` 工具同样以此作为默认与上限） |

忽略的目录：`.git`、`node_modules`、`.venv`、`dist`、`build`、`target`、`__pycache__`、`coverage`、`.next`、各缓存目录、`.repro-audit`，以及配置的存储根目录（当其位于项目内时）。

设置页允许写入 `enabled`、`root`、`workspaceRoot`、`maxFiles`、`maxDepth`、`maxFileBytes`、`archiveRoot`、`autoArchive`、`autoArchivePrompt`、`sessionPromptName`；`offlineVault` 与 `offlineVaultMaxPackages` 通过 `cordis.patch.yml` 或 profile 配置。

## 安全边界

- 项目只读；记录写入 `root` 下。若存储目录位于被扫描的树内（默认的 `.repro-audit/`），该目录会被排除，因此清单不会把自己生成的记录也纳入。
- 项目内的符号链接会被报告并跳过，绝不跟随。
- 离线包仓库只下载 lockfile 中带 `integrity` 校验值的包，下载后逐包核对哈希；校验失败的文件立即删除并报告，不会进入缓存。下载过程不执行任何包内代码，也不修改源项目。
- 会话日志回溯只读 `$DSH_HOME/sessions` 下的压缩日志，对文件数、单文件大小与递归深度设限；不执行任何命令，也不写入原目录。
- 设置页写回的配置在持久化前会按键名校验，非法值直接报错而不是静默忽略。
- 哈希上限用于防止内存暴涨；达到文件数上限时会报告，而不是静默忽略。
- `git` 以固定的只读参数运行，5 秒超时，并启用 `windowsHide`；不经 shell。仓库本地的 fsmonitor hook 被禁用（`-c core.fsmonitor=false`），`GIT_OPTIONAL_LOCKS=0` 阻止 `git status` 刷新/写入索引；继承来的 `GIT_*` 变量会被清除，因此 `git -C <root>` 无法被重定向到另一个仓库。

## 评测

README 的 hero 已换成**真实工具结果截图** `docs/assets/dsh-repro-audit-tool-card-2026-12-13.png`：工具的真实输出经 `make-session.mjs` 构造成宿主校验通过的 v4 会话 fixture，再由隔离 `DSH_HOME` 中的 DSH dsh-v0.3.0-rc.1 Web UI 渲染并用 Playwright 截图（2026-12-13；本仓无 `samples/quickstart`，输入来源与构造说明逐仓记在 `capture.json` 的 `input_constructed`/`input_note` 与同批 `spec-<repo>.json`；采集管线见 [`00-live/fleet-2026-12-13/assets/toolview-capture/README.md`](https://github.com/PerryLink/deepseek-community-hub/blob/main/00-live/fleet-2026-12-13/assets/toolview-capture/README.md)）。程序生成的旧 hero、流程图与演示图保留在 `docs/assets/` 供外链使用，均为示意图。

![dsh-repro-audit 基准评测：10 组冻结合成可复现性用例的真实运行 —— 10/10 全部通过，级别准确率 10/10，缺口 precision / recall 均 1.000，漂移检出与漂移发现完全匹配 3/3](https://raw.githubusercontent.com/PerryLink/dsh-repro-audit/main/docs/assets/dsh-repro-audit-demo.gif)

*示意渲染（Illustrative mockup）：由真实命令输出渲染的示意帧，不是真实截图。*

*动图是基准适配器的真实 stdout —— 每组 recipe 用全新的 `mkdtemp`，git 夹具相互隔离，漂移在清单记录之后施加，不联网（2026-11-21 复跑）。*

**62 个测试**：依赖归档与索引（锁文件解析含 pnpm v9 引号键与 peer 后缀、安装命令识别、归档建索引、去重、查询与会话提示表格、实时会话名称解析与兜底、宿主接口契约、离线安装说明中文标题的 UTF-8 断言）、会话日志回溯（zstd 日志解析、安装命令识别、绝对路径工作目录归档）、离线包仓库（按 integrity 提取 npm tarball 与 Python wheel、npm 缓存与 wheelhouse 布局、安装说明、校验失败与缺 integrity 跳过）、扫描（lockfile/数据/图表/seed/命令/运行时、跳过 `node_modules`、符号链接跳过但报告、项目配置不计为数据、小写 `.r` 脚本、文件数上限、排除自身存储（包括通过符号链接/短路径访问的工作区）、不执行 fsmonitor hook、忽略继承的 `GIT_*`）、清单级别（干净 → reproducible、无 seed → partial、无 git → not_reproducible、有未提交改动 → partial、空项目的缺口集合）、漂移（数据变化 + 图表缺失、干净重查）、运行时（合法 REP 记录、内联清单、带项目路径的已保存清单、拒绝格式错误的已保存清单并报 `INVALID_MANIFEST`、拒绝符号链接清单逃逸、路径逃逸）、tools（schema、manifest→check→card 端到端、失败分支、格式错误的 card 输入）、包契约。

### 合成可复现性基准

同工作区的兄弟仓库 `dsh-research-bench` 的 `data/repro` 下另有一组 **10 组确定性合成基准**（数据集 `repro` v0.1.0），不随本包分发。每个 case 是一份 **recipe** —— 相对路径→内容的文件映射、git 模式（`none`、`commit`、`dirty`、`commit-then-modify`）以及漂移操作（`none`、`modify:<path>`、`delete:<path>`）。适配器在全新的 `mkdtemp` 中物化 recipe，用 `ReproAuditRuntime.manifest` 记录清单，再对工作树施加漂移并调用 `ReproAuditRuntime.check`。期望级别与缺口代码集合由 recipe 与文档化的缺口规则手工给出；适配器绝不从插件输出反推期望值。

覆盖：1 组完整干净项目；2 组证据缺口（缺 seed、缺 lockfile）；2 组运行缺口（无运行命令、无 env 钉）；2 组 git 缺口（无 git 仓库、脏工作树）；3 组漂移（记录后改数据、记录后删数据、记录后改 lockfile）。缺 seed 的夹具在 commit 之后还改了一个被跟踪文件，因此同时覆盖两个 warning。四种 git 模式与三种漂移模式全部出现。

用下面的命令实测（Node 24.22.1、git 2.43.0）：

| 指标 | 结果 |
|---|---:|
| 级别准确率（manifest，记录时点） | 10/10（100%） |
| 缺口 precision / recall（micro，精确代码集合） | 1.000 / 1.000 |
| 缺口集合完全匹配 | 10/10 |
| 漂移检出率（findings 非空） | 3/3 |
| 漂移发现完全匹配（status + path） | 3/3 |
| 干净 case 无误报 | 7/7 |
| case 通过数 | 10/10 |

```sh
pnpm run build
pnpm run bench:repro        # 读取 ../dsh-research-bench/data/repro（可用 BENCH_DIR / --data 覆盖）
```

输出 `bench/results-repro.json` 与 `bench/results-repro.md`（不含时间戳；同一数据集上重复运行字节一致）。`git` 是硬前置条件：`PATH` 上没有 `git` 时适配器以退出码 2 结束。夹具仓库使用固定身份 `fixture@example.invalid`、空的全局 git 配置，并把记录存储放在项目之外，因此宿主 git 设置与记录目录都不会改变标签。

单元测试样例矩阵（同一批场景也有单元测试覆盖）：

| 场景 | 预期 | 覆盖 |
|---|---|---|
| 完整项目、干净工作树 | `reproducible`，0 个缺口 | 测试 + 基准 |
| 无 seed | `partial`，`no_seed` | 测试 + 基准 |
| 无 git | `not_reproducible`，`no_git_commit` | 测试 + 基准 |
| 有未提交改动 | `partial`，`dirty_worktree` | 测试 + 基准 |
| 清单生成后数据被修改 | 漂移 `changed`，`not_reproducible` | 测试 + 基准 |
| 图表被删除 | 漂移 `missing` | 测试 |
| 清单生成后数据被删除 | 漂移 `missing`，`not_reproducible` | 基准 |
| 清单生成后 lockfile 被修改 | 漂移 `changed`，`not_reproducible` | 基准 |
| 刚记录的清单 | 漂移为空 | 测试 + 基准 |

## 已知限制（v0.1）

- 只到元数据层面：不验证记录的命令是否真的能复现图表。
- seed 通过字面量模式发现；经由配置文件或环境变量注入的 seed 会被漏掉。
- 图表只做哈希，未与生成它的脚本关联（尚无溯源图）。
- 大型数据文件只记录为“未哈希”（并记一个缺口），而不是流式处理。
- 不识别 `.gitignore`：已被忽略但实际存在的文件，只要属于数据/图表/相应扩展名，仍会被哈希。
- 可复现性基准是合成的、规模很小（10 组 recipe）：它衡量扫描器层面的缺口与漂移规则，不代表真实项目的可复现性。1.0 分是回归基线，不是真实仓库准确率的无偏估计。
- 基准依赖 `git`；没有 `git` 的机器上 `bench:repro` 以退出码 2 结束且不写结果。
- 离线包仓库只覆盖 lockfile 中带 `integrity` 校验值的包；没有该字段的包会被跳过并报告。

## 许可

Apache-2.0。运行时不含第三方代码。

## 家族与致谢

<details>
<summary>展开全部插件</summary>

| 插件 | 状态 |
|---|---|
| **[dsh-aqua-input-check](https://github.com/PerryLink/dsh-aqua-input-check)** |  |
| **[dsh-archive-check](https://github.com/PerryLink/dsh-archive-check)** |  |
| **[dsh-auto-review](https://github.com/PerryLink/dsh-auto-review)** |  |
| **[dsh-autotier](https://github.com/PerryLink/dsh-autotier)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-background-agents](https://github.com/PerryLink/dsh-background-agents)** | 🚫 已退役 — 见仓库 README |
| **[dsh-bid-ca-precheck](https://github.com/PerryLink/dsh-bid-ca-precheck)** |  |
| **[dsh-bid-qual-check](https://github.com/PerryLink/dsh-bid-qual-check)** |  |
| **[dsh-budget](https://github.com/PerryLink/dsh-budget)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-cert-mcp](https://github.com/PerryLink/dsh-cert-mcp)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-check-pack](https://github.com/PerryLink/dsh-check-pack)** |  |
| **[dsh-checkpoint-rewind](https://github.com/PerryLink/dsh-checkpoint-rewind)** |  |
| **[dsh-claude-move](https://github.com/PerryLink/dsh-claude-move)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-click](https://github.com/PerryLink/dsh-click)** |  |
| **[dsh-clinic](https://github.com/PerryLink/dsh-clinic)** |  |
| **[dsh-codemod](https://github.com/PerryLink/dsh-codemod)** |  |
| **[dsh-community-bench](https://github.com/PerryLink/dsh-community-bench)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-composer-history](https://github.com/PerryLink/dsh-composer-history)** |  |
| **[dsh-contract-stance](https://github.com/PerryLink/dsh-contract-stance)** |  |
| **[dsh-customs-doc-check](https://github.com/PerryLink/dsh-customs-doc-check)** |  |
| **[dsh-data-quality](https://github.com/PerryLink/dsh-data-quality)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-defend](https://github.com/PerryLink/dsh-defend)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-demurrage-ledger](https://github.com/PerryLink/dsh-demurrage-ledger)** |  |
| **[dsh-dida](https://github.com/PerryLink/dsh-dida)** |  |
| **[dsh-doublecheck](https://github.com/PerryLink/dsh-doublecheck)** |  |
| **[dsh-draw](https://github.com/PerryLink/dsh-draw)** | 🧊 已冻结 — 见仓库 README |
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
| **[dsh-memento](https://github.com/PerryLink/dsh-memento)** | 🧊 已冻结 — 见仓库 README |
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
| **[dsh-reach](https://github.com/PerryLink/dsh-reach)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-repair-order-qc](https://github.com/PerryLink/dsh-repair-order-qc)** |  |
| **[dsh-research-report](https://github.com/PerryLink/dsh-research-report)** |  |
| **[dsh-review-reply-check](https://github.com/PerryLink/dsh-review-reply-check)** |  |
| **[dsh-rulefile-check](https://github.com/PerryLink/dsh-rulefile-check)** |  |
| **[dsh-safety-brief-check](https://github.com/PerryLink/dsh-safety-brief-check)** |  |
| **[dsh-scaffold](https://github.com/PerryLink/dsh-scaffold)** |  |
| **[dsh-score](https://github.com/PerryLink/dsh-score)** | 🧊 已冻结 — 见仓库 README |
| **[dsh-security-pack](https://github.com/PerryLink/dsh-security-pack)** |  |
| **[dsh-session-pin](https://github.com/PerryLink/dsh-session-pin)** | 🚫 已退役 — 见仓库 README |
| **[dsh-session-sync](https://github.com/PerryLink/dsh-session-sync)** |  |
| **[dsh-site-log-check](https://github.com/PerryLink/dsh-site-log-check)** |  |
| **[dsh-soe-decision-check](https://github.com/PerryLink/dsh-soe-decision-check)** |  |
| **[dsh-soilwater-check](https://github.com/PerryLink/dsh-soilwater-check)** |  |
| **[dsh-sop-sync-check](https://github.com/PerryLink/dsh-sop-sync-check)** |  |
| **[dsh-spc-gbt-adapter](https://github.com/PerryLink/dsh-spc-gbt-adapter)** |  |
| **[dsh-talk](https://github.com/PerryLink/dsh-talk)** |  |
| **[dsh-team-rooms](https://github.com/PerryLink/dsh-team-rooms)** | 🚫 已退役 — 见仓库 README |
| **[dsh-tender-extract](https://github.com/PerryLink/dsh-tender-extract)** |  |
| **[dsh-tender-matrix](https://github.com/PerryLink/dsh-tender-matrix)** |  |
| **[dsh-test-drive](https://github.com/PerryLink/dsh-test-drive)** |  |
| **[dsh-warranty-calc](https://github.com/PerryLink/dsh-warranty-calc)** |  |

</details>
