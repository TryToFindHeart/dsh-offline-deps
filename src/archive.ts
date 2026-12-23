/**
 * 依赖归档与索引。
 *
 * 把项目中的 lockfile 及其中声明的依赖统一复制到 archiveRoot，并写入 JSONL 索引；
 * 索引记录包名、版本、生态与来源，供离线环境查询复用，避免重复联网下载或手写依赖清单。
 * 本模块只读项目、只写归档目录，不执行任何项目代码。
 * @module dsh-offline-deps/archive
 */

import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ResolvedConfig } from './config.ts'
import { ecosystemOf, isLockfile, parseLockfile, type DependencyEcosystem } from './deps-lockfile.ts'
import { materializeOfflineVault, type OfflineVaultResult } from './offline-vault.ts'
import { ReproError } from './runtime.ts'
import { canonicalPath, isInside, scanProject } from './scan.ts'
import { VERSION } from './version.ts'

/** 索引文件名（JSONL，每行一条依赖）。 */
export const INDEX_FILE = 'index.jsonl'
/** 归档清单文件名。 */
export const MANIFEST_FILE = 'archive.json'

/** 索引中的一条依赖记录。 */
export interface DependencyEntry {
  readonly name: string
  readonly version: string
  readonly ecosystem: DependencyEcosystem
  /** 项目内的 lockfile 相对路径。 */
  readonly source: string
  /** 归档目录内的 lockfile 相对路径。 */
  readonly archivedPath: string
  readonly lockfileHash: string
  readonly capturedAt: string
  /** 可选的项目标签，来自 dep_archive 的 projectLabel 参数。 */
  readonly project?: string
}

/** 一个被归档的 lockfile。 */
export interface ArchivedLockfile {
  readonly source: string
  readonly archivedPath: string
  readonly hash: string
  readonly bytes: number
  readonly ecosystem: DependencyEcosystem
  readonly dependencyCount: number
}

/** 归档结果。 */
export interface ArchiveResult {
  readonly ok: true
  readonly projectPath: string
  readonly archiveRoot: string
  readonly lockfiles: readonly ArchivedLockfile[]
  readonly entries: readonly DependencyEntry[]
  readonly total: number
  readonly indexFile: string
  readonly manifestFile: string
  readonly capturedAt: string
  readonly warnings: readonly string[]
  /** 本轮生成的离线包仓库（实际可安装的 tarball / wheel）。 */
  readonly vaults: readonly OfflineVaultResult[]
}

/** 归档选项。 */
export interface ArchiveOptions {
  readonly path?: string
  /** 可选的项目标签，便于多项目共用索引时区分。 */
  readonly projectLabel?: string
  /** 临时覆盖工作区根目录：自动归档时安装命令的工作目录可能不同于插件默认 workspaceRoot。 */
  readonly workspaceRoot?: string
  /** 归档子目录标识；回溯多个目录时用它避免同名 lockfile 互相覆盖。 */
  readonly archiveId?: string
}

/** 索引查询选项。 */
export interface IndexQueryOptions {
  readonly name?: string
  readonly ecosystem?: DependencyEcosystem
  readonly limit?: number
}

/** 索引查询结果。 */
export interface IndexQueryResult {
  readonly ok: true
  readonly archiveRoot: string
  readonly indexFile: string
  readonly total: number
  /** 原始索引行数（去重前）。 */
  readonly rawTotal: number
  readonly entries: readonly DependencyEntry[]
  readonly truncated: boolean
}

/** 索引摘要。 */
export interface ArchiveSummary {
  readonly exists: boolean
  readonly indexFile: string
  readonly archiveRoot: string
  /** 原始索引行数（去重前）。 */
  readonly total: number
  /** 按生态 + 包名 + 版本去重后的依赖数量。 */
  readonly uniqueTotal: number
  readonly byEcosystem: Readonly<Record<string, number>>
  readonly lockfiles: number
  readonly lastCapturedAt?: string
}

/** 归档清单。 */
interface ArchiveManifest {
  readonly schemaVersion: 1
  readonly generatedAt: string
  readonly generator: { readonly name: string; readonly version: string }
  readonly archiveRoot: string
  readonly lockfiles: readonly ArchivedLockfile[]
  readonly totalEntries: number
}

/** 运行时选项。 */
export interface DependencyArchiveRuntimeOptions {
  readonly config: ResolvedConfig
  readonly now?: () => Date
}

/**
 * Escape one Markdown table cell so `|` and line breaks cannot break the row.
 * @param value - raw cell text.
 */
function escapeCell(value: string): string {
  return value.replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ')
}

/** 唯一依赖身份：同一生态、包名与版本在多个 lockfile 中只算一个依赖。 */
export function entryKey(entry: Pick<DependencyEntry, 'ecosystem' | 'name' | 'version'>): string {
  return `${entry.ecosystem}|${entry.name}|${entry.version}`
}

/** 按依赖身份去重，保留首次出现顺序。 */
export function dedupeEntries(entries: readonly DependencyEntry[]): DependencyEntry[] {
  const seen = new Set<string>()
  const unique: DependencyEntry[] = []
  for (const entry of entries) {
    const key = entryKey(entry)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(entry)
  }
  return unique
}

/**
 * Render the session-start prompt for an existing dependency index.
 *
 * When entries are supplied the prompt lists them as a Markdown table so the
 * agent (and the user) can see exactly which dependencies are available
 * offline without a tool call. The `index.jsonl` path is always mentioned so
 * the index location stays discoverable.
 *
 * @param summary - index summary.
 * @param entries - optional dependency rows to display as a table.
 */
export function renderDependencyPrompt(summary: ArchiveSummary, entries: readonly DependencyEntry[] = []): string {
  if (!summary.exists) return ''
  const distribution = Object.entries(summary.byEcosystem)
    .sort((a, b) => b[1] - a[1])
    .map(([ecosystem, count]) => `${ecosystem}:${count}`)
    .join(', ')
  const header = [
    `A dependency index exists at ${summary.indexFile} (${INDEX_FILE}): ${summary.uniqueTotal} unique dependencies (${summary.total} raw index rows) across ${summary.lockfiles} lockfile(s)${distribution === '' ? '' : ` (${distribution})`}.`,
    'Here is the index list (依赖索引列表):',
  ]
  if (entries.length === 0) {
    return [
      ...header,
      'Archived lockfiles sit next to the index under the same archive root. Use dep_index to look up offline dependency names/versions, or dep_archive to add more.',
      'Real offline-installable packages (npm tarballs / cacache, Python wheels) live in sibling directories ending in `-packages`; use dep_vault to build or refresh them.',
    ].join('\n')
  }
  const shown = entries.slice(0, 40)
  const table = [
    '| Name | Version | Ecosystem | Source |',
    '| --- | --- | --- | --- |',
    ...shown.map(entry => `| ${escapeCell(entry.name)} | ${escapeCell(entry.version)} | ${entry.ecosystem} | ${escapeCell(entry.source)} |`),
  ]
  // The session prompt passes a pre-truncated deduplicated slice.
  const hidden = Math.max(0, summary.uniqueTotal - shown.length)
  const more = hidden > 0
    ? `\n\n… and ${hidden} more are not shown (table truncated to the first ${shown.length}); call dep_index for the full list. 表格仅显示前 ${shown.length} 个，还有 ${hidden} 个未列出。`
    : ''
  return [
    ...header,
    '',
    ...table,
    more,
    '',
    `Archived lockfiles and ${INDEX_FILE} sit under the same archive root. Use dep_index to look up offline dependency names/versions, or dep_archive to add more.`,
    'Real offline-installable packages (npm tarballs / cacache, Python wheels) live in sibling directories ending in `-packages`; use dep_vault to build or refresh them.',
  ].join('\n')
}

/** 依赖归档运行时。 */
export class DependencyArchiveRuntime {
  readonly config: ResolvedConfig
  readonly #now: () => Date
  /** 本次运行已成功归档的 lockfile 绝对路径，用于自动捕获去重。 */
  readonly #seen = new Set<string>()

  constructor(options: DependencyArchiveRuntimeOptions) {
    this.config = options.config
    this.#now = options.now ?? (() => new Date())
  }

  /** 当前 ISO 时间戳。 */
  iso(): string {
    return this.#now().toISOString()
  }

  /** 标记某个 lockfile 已归档。 */
  markSeen(absoluteLockfile: string): void {
    this.#seen.add(absoluteLockfile)
  }

  /** 某个 lockfile 是否已在本会话归档过。 */
  hasSeen(absoluteLockfile: string): boolean {
    return this.#seen.has(absoluteLockfile)
  }

  /** 索引文件绝对路径。 */
  indexFile(): string {
    return path.join(this.config.archiveRoot, INDEX_FILE)
  }

  /** 扫描时排除归档目录，避免把归档产物当成项目依赖。 */
  #scanOptions(root: string) {
    const archiveRoot = canonicalPath(this.config.archiveRoot)
    const inside = archiveRoot !== root && isInside(root, archiveRoot)
    return {
      maxFiles: this.config.maxFiles,
      maxDepth: this.config.maxDepth,
      maxFileBytes: this.config.maxFileBytes,
      ...(inside ? { ignorePaths: [archiveRoot] } : {}),
    }
  }

  /** 解析项目目录（限制在 workspaceRoot 内）。 */
  async resolveDirectory(input?: string, workspaceRootOverride?: string): Promise<{ absolute: string; id: string }> {
    const root = workspaceRootOverride ?? this.config.workspaceRoot
    let realRoot: string
    try {
      realRoot = await realpath(root)
    } catch {
      throw new ReproError('NOT_FOUND', `workspace root does not exist: ${root}`)
    }
    const candidate = path.resolve(realRoot, input ?? '.')
    if (!isInside(realRoot, candidate)) throw new ReproError('PATH_ESCAPE', 'path resolves outside the workspace root')
    let real: string
    try {
      real = await realpath(candidate)
    } catch {
      throw new ReproError('NOT_FOUND', `project directory not found: ${input ?? '.'}`)
    }
    if (!isInside(realRoot, real)) throw new ReproError('PATH_ESCAPE', 'path escapes the workspace root through a symlink')
    if (!(await stat(real)).isDirectory()) throw new ReproError('NOT_A_DIRECTORY', `not a directory: ${input ?? '.'}`)
    return { absolute: real, id: path.relative(realRoot, real).split(path.sep).join('/') || '.' }
  }

  /** 读取当前索引，跳过损坏行。 */
  async readIndex(): Promise<DependencyEntry[]> {
    try {
      const raw = await readFile(this.indexFile(), 'utf8')
      const out: DependencyEntry[] = []
      for (const line of raw.split('\n')) {
        const text = line.trim()
        if (text === '') continue
        try {
          const entry = JSON.parse(text) as DependencyEntry
          if (typeof entry.name === 'string' && typeof entry.version === 'string'
            && typeof entry.ecosystem === 'string' && typeof entry.archivedPath === 'string'
            && typeof entry.capturedAt === 'string') out.push(entry)
        } catch {
          // 单行损坏不影响其余索引。
        }
      }
      return out
    } catch {
      return []
    }
  }

  /** 写入索引（先写临时文件再覆盖，避免半写状态）。 */
  async #writeIndex(entries: readonly DependencyEntry[]): Promise<void> {
    await mkdir(this.config.archiveRoot, { recursive: true })
    const lines = entries.map(entry => JSON.stringify(entry)).join('\n')
    const target = this.indexFile()
    const temporary = `${target}.tmp`
    await writeFile(temporary, `${lines}\n`, 'utf8')
    await writeFile(target, `${lines}\n`, 'utf8')
  }

  /** 写入归档清单。 */
  async #writeManifest(lockfiles: readonly ArchivedLockfile[], totalEntries: number, generatedAt: string): Promise<void> {
    const manifest: ArchiveManifest = {
      schemaVersion: 1,
      generatedAt,
      generator: { name: 'dsh-offline-deps/dependency-archive', version: VERSION },
      archiveRoot: this.config.archiveRoot,
      lockfiles,
      totalEntries,
    }
    const target = path.join(this.config.archiveRoot, MANIFEST_FILE)
    const temporary = `${target}.tmp`
    const text = `${JSON.stringify(manifest, null, 2)}\n`
    await writeFile(temporary, text, 'utf8')
    await writeFile(target, text, 'utf8')
  }

  /**
   * 扫描项目、归档 lockfile、重建索引。
   * @param options - 项目路径与可选标签。
   */
  async archive(options: ArchiveOptions = {}): Promise<ArchiveResult> {
    const directory = await this.resolveDirectory(options.path, options.workspaceRoot)
    const scan = await scanProject(directory.absolute, this.#scanOptions(directory.absolute))
    const lockfiles = scan.lockfiles.filter(file => isLockfile(path.basename(file.path)))
    const capturedAt = this.iso()
    await mkdir(this.config.archiveRoot, { recursive: true })

    const safeId = (options.archiveId ?? directory.id).replace(/[\\/:*?"<>|]/gu, '_')
    const archived: ArchivedLockfile[] = []
    const newEntries: DependencyEntry[] = []
    const vaults: OfflineVaultResult[] = []
    const warnings: string[] = [...scan.warnings]

    for (const lock of lockfiles) {
      const base = path.basename(lock.path)
      const ecosystem = ecosystemOf(base)
      const sourceAbs = path.join(directory.absolute, ...lock.path.split('/'))
      const content = await readFile(sourceAbs)
      const hash = `sha256:${createHash('sha256').update(content).digest('hex')}`
      // 回溯来源用「来源标识-原文件名」平铺到归档根目录，避免建子目录，也避免同名 lockfile 互相覆盖。
    // 普通项目归档保持原有「子目录/原文件名」结构。
    const archivedRelative = options.archiveId === undefined
      ? path.join(safeId, lock.path).split(path.sep).join('/')
      : `${safeId}-${path.basename(lock.path)}`
      const targetAbs = path.join(this.config.archiveRoot, ...archivedRelative.split('/'))
      await mkdir(path.dirname(targetAbs), { recursive: true })
      await copyFile(sourceAbs, targetAbs)
      this.markSeen(sourceAbs)

      // 除 lockfile 清单外，把真实依赖包本体也复制到归档目录，供离线安装与编译。
      if (this.config.offlineVault) {
        try {
          const vault = await materializeOfflineVault({
            archiveRoot: this.config.archiveRoot,
            lockfilePath: targetAbs,
            vaultId: safeId === '.' ? 'workspace' : safeId,
            ecosystem,
            maxPackages: this.config.offlineVaultMaxPackages,
          })
          vaults.push(vault)
          warnings.push(...vault.warnings.map(item => `${archivedRelative}: ${item}`))
        } catch (error) {
          warnings.push(`${archivedRelative}: offline vault failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }

      const dependencies = parseLockfile(base, content.toString('utf8'))
      for (const dependency of dependencies) {
        newEntries.push({
          name: dependency.name,
          version: dependency.version,
          ecosystem,
          source: lock.path,
          archivedPath: archivedRelative,
          lockfileHash: hash,
          capturedAt,
          ...(options.projectLabel === undefined ? {} : { project: options.projectLabel }),
        })
      }
      archived.push({
        source: lock.path,
        archivedPath: archivedRelative,
        hash,
        bytes: lock.bytes,
        ecosystem,
        dependencyCount: dependencies.length,
      })
    }

    // 按归档路径合并：同一份归档 lockfile 只保留最新条目，其他项目条目原样保留。
    const archivedPaths = new Set(archived.map(item => item.archivedPath))
    const previous = await this.readIndex()
    const kept = previous.filter(entry => !archivedPaths.has(entry.archivedPath))
    const entries = [...kept, ...newEntries]

    await this.#writeIndex(entries)
    await this.#writeManifest(archived, entries.length, capturedAt)

    return {
      ok: true,
      projectPath: directory.id,
      archiveRoot: this.config.archiveRoot,
      lockfiles: archived,
      entries: newEntries,
      total: entries.length,
      indexFile: this.indexFile(),
      manifestFile: path.join(this.config.archiveRoot, MANIFEST_FILE),
      capturedAt,
      warnings,
      vaults,
    }
  }

  /** 查询索引。 */
  async query(options: IndexQueryOptions = {}): Promise<IndexQueryResult> {
    const raw = await this.readIndex()
    const deduplicated = dedupeEntries(raw)
    const nameFilter = options.name?.toLowerCase()
    const filtered = deduplicated.filter(entry => {
      if (options.ecosystem !== undefined && entry.ecosystem !== options.ecosystem) return false
      if (nameFilter !== undefined && !entry.name.toLowerCase().includes(nameFilter)) return false
      return true
    })
    const limit = options.limit ?? Number.MAX_SAFE_INTEGER
    return {
      ok: true,
      archiveRoot: this.config.archiveRoot,
      indexFile: this.indexFile(),
      total: filtered.length,
      rawTotal: raw.length,
      entries: filtered.slice(0, limit),
      truncated: filtered.length > limit,
    }
  }

  /** 索引摘要，供会话提示使用。 */
  async summary(): Promise<ArchiveSummary> {
    const raw = await this.readIndex()
    const entries = dedupeEntries(raw)
    const byEcosystem: Record<string, number> = {}
    for (const entry of entries) byEcosystem[entry.ecosystem] = (byEcosystem[entry.ecosystem] ?? 0) + 1
    let lastCapturedAt: string | undefined
    for (const entry of entries) {
      if (lastCapturedAt === undefined || entry.capturedAt > lastCapturedAt) lastCapturedAt = entry.capturedAt
    }
    return {
      exists: raw.length > 0,
      indexFile: this.indexFile(),
      archiveRoot: this.config.archiveRoot,
      total: raw.length,
      uniqueTotal: entries.length,
      byEcosystem,
      lockfiles: new Set(raw.map(entry => entry.archivedPath)).size,
      ...(lastCapturedAt === undefined ? {} : { lastCapturedAt }),
    }
  }
}
