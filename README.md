# dsh-offline-deps — 依赖归档与离线索引

> `dsh-offline-deps`（原 `dsh-repro-audit`）是 **DeepSeek Harness 的依赖归档与离线索引插件**。默认归档目录沿用历史名称 `.repro-audit`，以保证已有归档与索引不因改名失效。

[English](README.en.md) · 中文为默认展示文档（GitHub 仓库首页与 npm 包页）

AI 在联网环境下装过的依赖，统一收进一个归档目录，连同 lockfile 和真实安装包一起备份；等切换到断网环境时，直接查索引、一条命令重装同一批依赖，不用再满世界找版本、手搓依赖清单。

## 它解决什么问题

| 痛点 | 本插件的做法 |
| --- | --- |
| AI 在不同目录、不同会话里 `npm install` / `pip install`，下载完就散在各处 | 监听成功的安装命令自动归档，也可以事后从会话日志回溯补档 |
| 离线环境下既查不到"当初到底装了什么"，也拿不到包本体 | 把 lockfile 平铺备份到统一目录，解析包名与版本写入 `index.jsonl`，并按 `integrity` 校验下载真实 tarball / wheel |
| 换机器、进无网环境后要重新找依赖、猜版本 | 把整个归档目录拷过去，按 `OFFLINE-INSTALL.md` 里的命令一键离线重装 |
| 想看归档了什么，却要记一堆工具调用 | DSH 设置页提供可视化配置、模糊搜索、分页浏览和手动归档按钮；新会话开始时系统提示也会主动告知索引位置与内容 |

## 核心能力

### 1. 自动归档并建立索引
AI 成功执行依赖安装命令后，插件从 `tools/result` 事件识别命令和工作目录，把项目里的 lockfile **复制一份**（不移动原件）到归档根目录，解析出「生态 + 包名 + 版本」写入 `index.jsonl`，同时生成归档清单 `archive.json`。

支持识别的常见安装命令：`npm i/install/add/ci`、`pnpm i/install/add/fetch`、`yarn add/install`、`bun add/install`、`pip install`、`poetry add/install`、`uv add/pip install/sync`、`cargo add/install/fetch`、`go get/mod download/tidy`、`composer require/install/update`、`bundle add/install`、`gem install`。

### 2. 会话日志回溯补档
装依赖时忘了归档、或者当时是在另一个目录装的？`dep_backfill`（以及设置页的「回溯会话下载」按钮）会只读解析 `$DSH_HOME/sessions/**/session.v*.jsonl.zstd` 压缩日志，找出历史安装命令及其工作目录，把对应 lockfile 补拷一份到归档目录。不执行任何命令，也不改动原目录。

### 3. 真实离线安装包仓库
只存 lockfile 清单还不够，离线环境需要包本体。归档时若开启 `offlineVault`，插件会按 lockfile 里的 `integrity` 校验值下载真实包文件，并构造可直接使用的离线仓库：

- **npm / pnpm / yarn / bun**：保存 tarball，生成标准 `npm cacache`，离线执行 `npm ci --offline --cache <dir>`；
- **Python**：保存 wheel，生成 wheelhouse，离线执行 `pip install --no-index --find-links <dir>`；
- 每个仓库目录附带 `OFFLINE-INSTALL.md`，写明可直接复制的离线安装命令。

缺少 `integrity` 或校验不通过的包会被跳过并在警告中列出，不会静默混入损坏文件。

### 4. 设置页与会话提示
- **设置页**：在 DSH 的 `Dependency Archive & Offline Index` 配置区，可以修改归档路径、扫描上限、开关与提示区名称，手动触发归档 / 回溯，并按名称、版本、生态、来源、项目模糊搜索索引表格。表格每页 10 条、可「加载更多」，「项目」列显示实时会话名称 + 6 位短码，过长时自动平滑滚动（鼠标悬停暂停），点击复制完整标题与会话 ID。
- **会话提示**：索引存在时，新会话的系统提示会自动插入 `dependency-index` 段，告知 `index.jsonl` 位置、去重后依赖总数、各生态分布，并以 4 列表格列出前 40 个去重依赖（名称 / 版本 / 生态 / 来源）；超出部分会提示剩余数量并引导调用 `dep_index` 查询完整列表。

## 快速开始

### 安装

```sh
dsh plugin --profile <name> add dsh-offline-deps
dsh --profile <name> --dump-config | grep dsh-offline-deps
```

要求：Node `>=18.0.0`（仅 ESM），DeepSeek Harness `>=0.2.1-rc.5 <0.4.0-0`；运行时依赖为 **零**，不再需要单独安装 `dsh-research-core`，仅通过 Cordis 挂载。

**低版本兼容说明**：0.2.x 宿主下设置页路由自动改用 `webServer.register`、配置保存改用 `settings.update`，`tools/result` 实时捕捉与会话提示照常工作；Node 18 不提供 `zstd` 解压能力，因此「回溯会话下载」不可用，但联网安装时的实时归档不受影响。此时插件会在启动日志输出警告，并在设置页顶部显示醒目的「Node 版本过旧」横幅（含当前版本与建议升级到 Node 22.15+），点击回溯按钮时也会展示具体原因。升级到 Node 22.15+ 后即可恢复完整历史回溯。

### 第一次归档

三种方式任选其一：

1. **自动**：让 AI 在联网环境安装一次依赖，成功后自动归档；
2. **设置页**：打开 `Dependency Archive & Offline Index`，点「立即归档」（会同时回放会话日志补档）；
3. **工具**：调用 `dep_archive`，必要时指定 `path` 与 `projectLabel`。

### 迁移到离线环境

```sh
# 1. 联网机器上把整个归档目录（默认 <profile>/.repro-audit/dependencies）拷到离线机器
# 2. 在离线机器打开归档目录，查看对应包仓库里的 OFFLINE-INSTALL.md
# 3. 按其中的命令离线重装，例如：
npm ci --offline --cache <vault-dir>/npm
pip install --no-index --find-links <vault-dir>/pip -r requirements.txt
```

离线时还可以直接调用 `dep_index` 查已归档的包名与版本，不需要联网，也不必猜版本号。

## 设置页

| 区域 | 内容 |
| --- | --- |
| 归档存储位置 | 索引与归档 lockfile 的根目录（绝对路径）；备份副本统一平铺在其 `dependencies` 子目录中 |
| 依赖下载位置 | 自动扫描与归档所依据的工作区根目录（绝对路径） |
| 扫描限制 | `maxFiles`、`maxDepth`、`maxFileBytes` |
| 开关 | 插件已启用、安装后自动归档、会话中提示索引 |
| 提示区名称 | 系统提示段的稳定名称，默认 `dependency-index` |
| 操作 | 保存设置、重新加载、立即归档、回溯会话下载、刷新、加载更多 |
| 索引表格 | 名称 / 版本 / 生态 / 来源 / 项目；支持模糊搜索、去重计数（同时显示原始行数）、点击项目列复制 |

设置页通过 `/api/offline-deps/*` 与宿主通信，配置改动在 0.3.x 经 `configEditor.edit`、在 0.2.x 经 `settings.update` 持久化后立即生效。若宿主仍加载旧版插件而缺少分页接口，页面会自动降级为客户端去重、过滤和分页，并提示重启 DSH 以启用全量搜索。

## 工具速查

| 工具 | 作用 | 主要参数 |
| --- | --- | --- |
| `dep_archive` | 归档项目 lockfile 并重建离线索引（开启 `offlineVault` 时同时备份真实包） | `path`、`projectLabel` |
| `dep_index` | 按包名或生态查询已归档依赖 | `name`、`ecosystem`、`limit` |
| `dep_backfill` | 从会话日志回放历史安装命令并补档 | `days` |
| `dep_vault` | 对已归档的某个 lockfile 生成 / 刷新离线包仓库 | `lockfile`（必填，归档目录内的文件名）、`maxPackages` |

四个工具均只读项目代码、只写归档目录，不执行项目代码。

沿用原包名的 3 个兼容工具仍然挂载，但不再是本插件的主用途：
`repro_manifest`（记录可复现性证据清单）、`repro_check`（对比清单漂移）、`repro_card`（输出 Markdown + SARIF 报告卡）。

## 归档目录与索引结构

默认归档根目录为 `<profile>/.repro-audit/dependencies`（由 `root` + `archiveRoot` 决定）：

```text
dependencies/
├── index.jsonl                    # 每行一条依赖记录（JSONL）
├── archive.json                   # 归档清单：lockfile 列表、哈希、依赖数、生成器版本
├── _dep-<id>-package-lock.json    # 平铺保存的 lockfile 副本
├── _dep-<id>-packages/            # 真实离线包仓库
│   ├── npm/                       # tarball + cacache
│   ├── pip/                       # wheelhouse
│   └── OFFLINE-INSTALL.md         # 中文标题的离线安装说明
└── ...
```

`index.jsonl` 单条记录示例：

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

**去重口径**：索引按「生态 + 包名 + 版本」去重。设置页、系统提示和 `summary.uniqueTotal` / `query.total` 使用去重后的数量；`summary.total` / `query.rawTotal` 保留原始索引行数，便于核对同一依赖在多个项目中的重复出现。

**项目列**：`session:<id>` 标签会优先解析 DSH 实时会话缓存中的会话名称，再回退到 `session-flow` 索引与压缩会话日志的首条用户消息，最终显示为「会话名称 6位短码」；无法解析时显示「会话 6位短码」。

## 自动归档与回溯机制

- **实时捕获**：`tools/result` 事件触发，识别安装命令及其绝对路径工作目录；即使安装目录不在默认 `workspaceRoot` 内，也会以该目录作为归档项目根，避免越界拒绝。
- **历史回溯**：只读 `$DSH_HOME/sessions` 下的 zstd 压缩 JSONL，提取 `tool/call` 中的命令与 `workdir`，按绝对路径补拷 lockfile；支持用 `days` 限制时间范围。该能力需要 Node 22.15+ 的 `zstd` 支持，Node 18 下会降级并明确提示。
- **支持的 lockfile**：`package-lock.json`、`npm-shrinkwrap.json`、`pnpm-lock.yaml`（含 v9 引号键与 peer 后缀）、`yarn.lock`、`bun.lockb`、`poetry.lock`、`Pipfile.lock`、`requirements.txt`、`uv.lock`、`environment.yml/yaml`、`Cargo.lock`、`go.sum`、`composer.lock`、`Gemfile.lock`、`renv.lock`。

## 宿主接口

设置页使用的 5 条宿主路由（均通过 `connection.fetch.register` 注册）：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `GET` | `/api/offline-deps/state` | 读取当前配置、索引摘要、依赖行与会话标题映射 |
| `POST` | `/api/offline-deps/entries` | 模糊过滤与分页查询依赖行 |
| `POST` | `/api/offline-deps/config` | 校验并持久化设置页可写字段 |
| `POST` | `/api/offline-deps/archive` | 手动归档；`backfill: true` 时同时回溯会话日志 |
| `POST` | `/api/offline-deps/backfill` | 仅执行会话日志回溯补档 |

## 配置参考

| 键 | 默认值 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | `false` 时不挂载任何工具与页面 |
| `root` | `.repro-audit` | 索引与归档记录的根目录 |
| `workspaceRoot` | `process.cwd()` | 项目路径必须解析到该目录内（自动归档可被安装命令的绝对路径覆盖） |
| `maxFiles` | `2000` | 每次扫描访问的文件数上限 |
| `maxDepth` | `6` | 目录深度上限 |
| `maxFileBytes` | `8388608` | 单文件哈希上限（8 MiB） |
| `archiveRoot` | `dependencies` | 依赖归档目录（相对 `root` 解析） |
| `autoArchive` | `true` | 成功执行安装命令后自动归档并建索引 |
| `offlineVault` | `true` | 归档时自动备份真实离线安装包 |
| `offlineVaultMaxPackages` | `2000` | 单次自动下载的包数上限 |
| `autoArchivePrompt` | `true` | 新会话系统提示中告知依赖索引 |
| `sessionPromptName` | `dependency-index` | 系统提示段的稳定名称 |

设置页允许写入：`enabled`、`archiveRoot`、`workspaceRoot`、`autoArchive`、`autoArchivePrompt`、`sessionPromptName`、`maxFiles`、`maxDepth`、`maxFileBytes`；`root`、`offlineVault` 与 `offlineVaultMaxPackages` 通过 `cordis.patch.yml` 或 profile 配置修改。

## 安全边界

- **只读项目代码、只写归档目录**：不执行项目代码，不替项目构建，不修改被归档的源项目。
- **有界扫描**：文件数、目录深度、单文件哈希大小、会话日志数量、标题缓存与下载包数均设有上限。
- **完整性校验**：离线包按 lockfile 的 `integrity` 校验；缺失或校验失败的包会被跳过并报告。
- **路径约束**：项目路径必须落在允许的工作区内，归档文件名禁止目录逃逸；非法输入会抛出可读错误而非静默忽略。

## 开发与校验

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm test
pnpm run build
pnpm run verify:package
pnpm run check
```

`pnpm run check` 是聚合门禁。测试覆盖锁文件解析、安装命令识别、归档建索引与去重、会话日志回溯、离线包仓库、会话标题解析、宿主接口契约、设置页降级与包契约。

## 许可

Apache-2.0，见 [LICENSE](LICENSE)。
