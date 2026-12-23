/**
 * 会话日志回溯：从已发生的工具调用中找回依赖安装行为。
 *
 * DSH 把每个会话的事件以 zstd 压缩的 JSONL 存在 $DSH_HOME/sessions 下。
 * tool/call 事件记录了工具名与参数，其中 pwsh 等工具的 arguments 含
 * command 与 workdir。本模块只读这些日志，识别安装命令并汇总其工作目录，
 * 供归档器按绝对路径拷贝 lockfile —— 不依赖用户记得填路径，也不受
 * workspaceRoot 限制，正好补上"事后回放下载行为"这一缺口。
 *
 * 只读、有界：限制会话文件数量、单文件大小与递归深度，不执行任何命令。
 * @module dsh-offline-deps/session-archive
 */

import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import type { ArchivedLockfile, DependencyArchiveRuntime } from './archive.ts'
import { detectInstaller } from './dep-capture.ts'
import type { DependencyEcosystem } from './deps-lockfile.ts'
import { scanProject } from './scan.ts'
import { hasZstdSupport, nodeTooOldWarning, zstdDecompressOrUndefined } from './zstd.ts'

/** 一次从会话日志中回溯出的安装行为。 */
export interface SessionInstall {
  readonly command: string
  readonly ecosystem: DependencyEcosystem
  readonly cwd: string
  readonly sessionId: string
  readonly time?: number
}

/** 回溯扫描选项。 */
export interface SessionScanOptions {
  /** 会话根目录，默认 $DSH_HOME/sessions。 */
  readonly sessionsRoot?: string
  /** 最多读取多少个会话日志文件（按修改时间倒序）。 */
  readonly maxFiles?: number
  /** 单个压缩日志的最大字节数。 */
  readonly maxCompressedBytes?: number
  /** 解压后文本的最大字节数。 */
  readonly maxDecompressedBytes?: number
  /** 只回溯该时间点之后的事件（毫秒时间戳）。 */
  readonly sinceMs?: number
}

/** 回溯归档结果。 */
export interface BackfillResult {
  readonly ok: true
  readonly scannedSessions: number
  readonly installsFound: number
  readonly archivedDirectories: number
  readonly lockfiles: readonly ArchivedLockfile[]
  readonly skipped: readonly string[]
  readonly errors: readonly string[]
}

/** 扫描结果（回溯阶段，尚未归档）。 */
interface InstallScan {
  readonly installs: readonly SessionInstall[]
  readonly scannedSessions: number
  readonly errors: readonly string[]
}

/** 判断是否为普通对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 解析 tool/call 的 arguments（日志里通常是 JSON 字符串）。 */
function parseArguments(raw: unknown): Record<string, unknown> | undefined {
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw)
      return isRecord(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }
  return isRecord(raw) ? raw : undefined
}

/** 从参数对象里取命令文本。 */
function commandOf(args: Record<string, unknown>): string | undefined {
  for (const key of ['command', 'cmd', 'script']) {
    const value = args[key]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return undefined
}

/**
 * 从命令文本里解析 Set-Location / cd 的目标目录。
 * 支持 `$dir = 'path'; Set-Location -LiteralPath $dir` 这种先赋值再切换的写法。
 * @param command - 完整命令文本。
 */
function cwdFromCommand(command: string): string | undefined {
  const variables = new Map<string, string>()
  for (const match of command.matchAll(/\$([A-Za-z_]\w*)\s*=\s*(['"])(.+?)\2/gu)) {
    variables.set(match[1]!, match[3]!)
  }
  const patterns = [
    /Set-Location(?:\s+-LiteralPath)?\s+(?:"([^"]+)"|'([^']+)'|([^\s;]+))/giu,
    /(?:^|[;\n])\s*cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;]+))/giu,
  ]
  for (const pattern of patterns) {
    const matches = [...command.matchAll(pattern)]
    for (const match of matches.reverse()) {
      let candidate = match[1] ?? match[2] ?? match[3] ?? ''
      if (candidate.startsWith('$')) candidate = variables.get(candidate.slice(1)) ?? ''
      if (candidate !== '' && path.isAbsolute(candidate)) return candidate
    }
  }
  return undefined
}

/** 从参数对象里取绝对路径工作目录，取不到时退回命令文本里的 cd 目标。 */
function cwdOf(args: Record<string, unknown>, command: string): string | undefined {
  for (const key of ['workdir', 'cwd']) {
    const value = args[key]
    if (typeof value === 'string' && value !== '' && path.isAbsolute(value)) return value
  }
  return cwdFromCommand(command)
}

/** 递归查找会话日志文件。 */
async function findSessionFiles(root: string): Promise<{ file: string; mtimeMs: number }[]> {
  const out: { file: string; mtimeMs: number }[] = []
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 4) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full, depth + 1)
      } else if (entry.isFile() && /^session\.v\d+\.jsonl\.zstd$/u.test(entry.name)) {
        try {
          const info = await stat(full)
          out.push({ file: full, mtimeMs: info.mtimeMs })
        } catch {
          // 文件可能正在写入或刚被清理，跳过。
        }
      }
    }
  }
  await walk(root, 0)
  return out
}

/** 默认会话根目录。 */
function defaultSessionsRoot(): string {
  const fromEnv = process.env['DSH_HOME']
  return typeof fromEnv === 'string' && fromEnv !== ''
    ? path.join(fromEnv, 'sessions')
    : path.join(homedir(), '.dsh', 'sessions')
}

/** 从单个会话日志里提取安装事件。 */
async function scanSessionFile(
  file: string,
  sessionId: string,
  options: { maxCompressedBytes: number; maxDecompressedBytes: number; sinceMs?: number },
): Promise<{ installs: SessionInstall[]; error?: string }> {
  try {
    const info = await stat(file)
    if (info.size > options.maxCompressedBytes) return { installs: [], error: `session log too large: ${file}` }
    const buffer = await readFile(file)
    const plain = zstdDecompressOrUndefined(buffer)
    if (plain === undefined) {
      return { installs: [], error: nodeTooOldWarning()?.message ?? 'zstd decompression unavailable; session log skipped' }
    }
    if (plain.byteLength > options.maxDecompressedBytes) return { installs: [], error: `decompressed session log too large: ${file}` }
    const installs: SessionInstall[] = []
    const seen = new Set<string>()
    for (const line of plain.toString('utf8').split('\n')) {
      if (line === '' || !line.includes('"tool/call"')) continue
      let event: { type?: unknown; time?: unknown; data?: unknown }
      try {
        event = JSON.parse(line) as typeof event
      } catch {
        continue
      }
      if (event.type !== 'tool/call' || !isRecord(event.data)) continue
      if (typeof event.time === 'number' && options.sinceMs !== undefined && event.time < options.sinceMs) continue
      const args = parseArguments(event.data['arguments'])
      if (args === undefined) continue
      const command = commandOf(args)
      if (command === undefined) continue
      const cwd = cwdOf(args, command)
      if (cwd === undefined) continue
      const ecosystem = detectInstaller(command)
      if (ecosystem === undefined) continue
      const key = `${cwd}\u0000${command}`
      if (seen.has(key)) continue
      seen.add(key)
      installs.push({
        command,
        ecosystem,
        cwd,
        sessionId,
        ...(typeof event.time === 'number' ? { time: event.time } : {}),
      })
    }
    return { installs }
  } catch (error) {
    return { installs: [], error: `cannot read session log ${file}: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/**
 * 扫描会话日志，找出所有依赖安装行为及其工作目录。
 * @param options - 扫描范围与上限。
 */
export async function scanSessionInstalls(options: SessionScanOptions = {}): Promise<InstallScan> {
  if (!hasZstdSupport) {
    return {
      installs: [],
      scannedSessions: 0,
      errors: [nodeTooOldWarning()?.message ?? 'zstd decompression unavailable; session log backfill unavailable on this runtime'],
    }
  }
  const root = options.sessionsRoot ?? defaultSessionsRoot()
  const maxFiles = options.maxFiles ?? 200
  const maxCompressedBytes = options.maxCompressedBytes ?? 64 * 1024 * 1024
  const maxDecompressedBytes = options.maxDecompressedBytes ?? 256 * 1024 * 1024
  const files = await findSessionFiles(root)
  // 按修改时间倒序选择，保证最近发生（含当前会话）的下载一定在扫描范围内。
  files.sort((left, right) => right.mtimeMs - left.mtimeMs)
  const selected = files.slice(0, maxFiles).map(item => item.file)
  const installs: SessionInstall[] = []
  const errors: string[] = []
  const seen = new Set<string>()
  for (const file of selected) {
    const sessionId = path.basename(path.dirname(file))
    const result = await scanSessionFile(file, sessionId, {
      maxCompressedBytes,
      maxDecompressedBytes,
      ...(options.sinceMs === undefined ? {} : { sinceMs: options.sinceMs }),
    })
    errors.push(...(result.error === undefined ? [] : [result.error]))
    for (const install of result.installs) {
      const key = `${install.cwd}\u0000${install.command}`
      if (seen.has(key)) continue
      seen.add(key)
      installs.push(install)
    }
  }
  return { installs, scannedSessions: selected.length, errors }
}

/**
 * 回溯会话日志并把找到的依赖按绝对路径归档。
 *
 * 每个工作目录只归档一次；目录里没有 lockfile 时跳过（没有可备份的锁文件）。
 * 归档走 runtime.archive 的 copy 语义，原目录分毫不动。
 *
 * @param runtime - 依赖归档运行时。
 * @param options - 回溯与归档选项。
 */
export async function backfillSessionInstalls(
  runtime: DependencyArchiveRuntime,
  options: SessionScanOptions & { readonly projectLabelPrefix?: string } = {},
): Promise<BackfillResult> {
  const scan = await scanSessionInstalls(options)
  const prefix = options.projectLabelPrefix ?? 'session:'
  const lockfiles: ArchivedLockfile[] = []
  const skipped: string[] = []
  const errors = [...scan.errors]
  const seenDirs = new Set<string>()
  for (const install of scan.installs) {
    if (seenDirs.has(install.cwd)) continue
    seenDirs.add(install.cwd)
    try {
      const project = await scanProject(install.cwd, {
        maxFiles: 200,
        maxDepth: 3,
        maxFileBytes: runtime.config.maxFileBytes,
      })
      if (project.lockfiles.length === 0) {
        skipped.push(`${install.cwd}: no lockfile found`)
        continue
      }
      const digest = createHash('sha256').update(install.cwd).digest('hex').slice(0, 8)
      const archiveId = `${path.basename(install.cwd)}-${digest}`
      const archived = await runtime.archive({
        path: '.',
        workspaceRoot: install.cwd,
        archiveId,
        projectLabel: `${prefix}${install.sessionId}`,
      })
      lockfiles.push(...archived.lockfiles)
    } catch (error) {
      errors.push(`${install.cwd}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return {
    ok: true,
    scannedSessions: scan.scannedSessions,
    installsFound: scan.installs.length,
    archivedDirectories: lockfiles.length,
    lockfiles,
    skipped,
    errors,
  }
}
