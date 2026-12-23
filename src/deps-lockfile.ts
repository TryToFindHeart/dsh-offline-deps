/**
 * 依赖锁文件识别与解析。
 *
 * 从项目中的 lockfile 提取「包名 + 版本」，用于建立可离线复用的依赖索引。
 * 本模块只读、有界、不执行任何项目代码；无法解析的锁文件仍会被归档，
 * 只是依赖条目数为 0。锁文件清单与 scan.ts 的 LOCKFILES 共用。
 * @module dsh-offline-deps/deps-lockfile
 */

import { LOCKFILES } from './scan.ts'

/** 依赖生态。 */
export type DependencyEcosystem =
  | 'npm' | 'pnpm' | 'yarn' | 'bun'
  | 'python' | 'rust' | 'go' | 'php' | 'ruby' | 'r' | 'unknown'

/** 一条包名-版本记录。 */
export interface NameVersion {
  readonly name: string
  readonly version: string
}

/** 锁文件名到生态的映射。 */
const ECOSYSTEM_BY_FILE: Readonly<Record<string, DependencyEcosystem>> = {
  'package-lock.json': 'npm',
  'npm-shrinkwrap.json': 'npm',
  'pnpm-lock.yaml': 'pnpm',
  'yarn.lock': 'yarn',
  'bun.lockb': 'bun',
  'poetry.lock': 'python',
  'Pipfile.lock': 'python',
  'requirements.txt': 'python',
  'uv.lock': 'python',
  'environment.yml': 'python',
  'environment.yaml': 'python',
  'renv.lock': 'r',
  'Cargo.lock': 'rust',
  'go.sum': 'go',
  'composer.lock': 'php',
  'Gemfile.lock': 'ruby',
}

/** 文件是否是已知 lockfile。 */
export function isLockfile(baseName: string): boolean {
  return LOCKFILES.has(baseName)
}

/** 返回 lockfile 的生态分类。 */
export function ecosystemOf(baseName: string): DependencyEcosystem {
  return ECOSYSTEM_BY_FILE[baseName] ?? 'unknown'
}

/** 去重并排序，保证索引稳定可比对。 */
function normalize(entries: readonly NameVersion[]): NameVersion[] {
  const seen = new Set<string>()
  const out: NameVersion[] = []
  for (const entry of entries) {
    const name = entry.name.trim()
    const version = entry.version.trim()
    if (name === '' || version === '') continue
    const key = `${name}@${version}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ name, version })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}

/** 解析 npm package-lock.json / npm-shrinkwrap.json。 */
function parseNpmLock(content: string): NameVersion[] {
  const parsed: unknown = JSON.parse(content)
  if (typeof parsed !== 'object' || parsed === null) return []
  const root = parsed as { packages?: unknown; dependencies?: unknown }
  const out: NameVersion[] = []
  if (typeof root.packages === 'object' && root.packages !== null) {
    for (const [key, value] of Object.entries(root.packages)) {
      if (key === '' || typeof value !== 'object' || value === null) continue
      const info = value as { version?: unknown }
      if (typeof info.version !== 'string') continue
      const marker = 'node_modules/'
      const at = key.lastIndexOf(marker)
      out.push({ name: at >= 0 ? key.slice(at + marker.length) : key, version: info.version })
    }
  }
  if (out.length === 0 && typeof root.dependencies === 'object' && root.dependencies !== null) {
    for (const [name, value] of Object.entries(root.dependencies)) {
      if (typeof value !== 'object' || value === null) continue
      const info = value as { version?: unknown }
      if (typeof info.version === 'string') out.push({ name, version: info.version })
    }
  }
  return normalize(out)
}

/** 解析 pnpm-lock.yaml 的 packages 区块，兼容 v9 的 name@version 与旧版 /name/version。 */
function parsePnpmLock(content: string): NameVersion[] {
  const out: NameVersion[] = []
  let inPackages = false
  for (const line of content.split('\n')) {
    if (/^packages:\s*$/u.test(line)) {
      inPackages = true
      continue
    }
    if (inPackages && /^\S/u.test(line)) {
      inPackages = false
      continue
    }
    if (!inPackages) continue
    const match = /^ {2}([^:]+):\s*$/u.exec(line)
    if (match === null) continue
    // v9 的 key 可能被引号包裹，且末尾带 peer 解析后缀，如 (react@18.0.0)
    const key = match[1]!.trim().replace(/^['"]|['"]$/gu, '').replace(/\(.*\)$/u, '')
    if (key === '') continue
    let name: string
    let version: string
    if (key.startsWith('/')) {
      const parts = key.split('/')
      version = parts.pop() ?? ''
      name = parts.join('/').replace(/^\//u, '')
    } else {
      const at = key.lastIndexOf('@')
      if (at <= 0) continue
      name = key.slice(0, at)
      version = key.slice(at + 1)
    }
    if (name === '' || !/^\d/u.test(version)) continue
    out.push({ name, version })
  }
  return normalize(out)
}

/** 解析 yarn.lock 的条目头与 version 行。 */
function parseYarnLock(content: string): NameVersion[] {
  const out: NameVersion[] = []
  let pending: string[] = []
  for (const line of content.split('\n')) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    const header = /^(\S.*):\s*$/u.exec(line)
    if (header !== null) {
      pending = header[1]!
        .split(',')
        .map(item => item.trim().replace(/^"|"$/gu, ''))
        .map(spec => spec.replace(/@[^@]*$/u, ''))
      continue
    }
    const version = /^\s+version\s+"?([^"\s]+)"?/u.exec(line)
    if (version !== null && pending.length > 0) {
      for (const name of pending) out.push({ name, version: version[1]! })
      pending = []
    }
  }
  return normalize(out)
}

/** 解析 requirements.txt。 */
function parseRequirements(content: string): NameVersion[] {
  const out: NameVersion[] = []
  for (const line of content.split('\n')) {
    const text = line.trim()
    if (text === '' || text.startsWith('#') || text.startsWith('-')) continue
    const pinned = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*(?:==|===|>=|<=|~=|!=|>|<)\s*([^\s;]+)/u.exec(text)
    if (pinned !== null) {
      out.push({ name: pinned[1]!, version: pinned[2]! })
      continue
    }
    const bare = /^([A-Za-z0-9][A-Za-z0-9_.-]*)$/u.exec(text)
    if (bare !== null) out.push({ name: bare[1]!, version: '*' })
  }
  return normalize(out)
}

/** 解析 Pipfile.lock 的 default / develop 段。 */
function parsePipfileLock(content: string): NameVersion[] {
  const parsed: unknown = JSON.parse(content)
  if (typeof parsed !== 'object' || parsed === null) return []
  const out: NameVersion[] = []
  for (const section of ['default', 'develop']) {
    const entries = (parsed as Record<string, unknown>)[section]
    if (typeof entries !== 'object' || entries === null) continue
    for (const [name, value] of Object.entries(entries)) {
      if (typeof value !== 'object' || value === null) continue
      const version = (value as { version?: unknown }).version
      if (typeof version === 'string') out.push({ name, version: version.replace(/^==/u, '') })
    }
  }
  return normalize(out)
}

/** 解析 TOML 中重复的 [[package]] 块（poetry / uv / Cargo）。 */
function parseTomlPackages(content: string): NameVersion[] {
  const out: NameVersion[] = []
  let name: string | undefined
  let version: string | undefined
  const flush = (): void => {
    if (name !== undefined && version !== undefined) out.push({ name, version })
    name = undefined
    version = undefined
  }
  for (const line of content.split('\n')) {
    if (/^\s*\[\[package\]\]\s*$/u.test(line)) {
      flush()
      continue
    }
    const nameMatch = /^\s*name\s*=\s*["']([^"']+)["']/u.exec(line)
    if (nameMatch !== null) {
      name = nameMatch[1]!
      continue
    }
    const versionMatch = /^\s*version\s*=\s*["']([^"']+)["']/u.exec(line)
    if (versionMatch !== null) version = versionMatch[1]!
  }
  flush()
  return normalize(out)
}

/** 解析 go.sum。 */
function parseGoSum(content: string): NameVersion[] {
  const out: NameVersion[] = []
  for (const line of content.split('\n')) {
    const match = /^(\S+)\s+(v\S+)\s+h1:/u.exec(line.trim())
    if (match !== null) out.push({ name: match[1]!, version: match[2]! })
  }
  return normalize(out)
}

/** 解析 composer.lock 的 packages / packages-dev。 */
function parseComposerLock(content: string): NameVersion[] {
  const parsed: unknown = JSON.parse(content)
  if (typeof parsed !== 'object' || parsed === null) return []
  const out: NameVersion[] = []
  for (const section of ['packages', 'packages-dev']) {
    const entries = (parsed as Record<string, unknown>)[section]
    if (!Array.isArray(entries)) continue
    for (const entry of entries) {
      if (typeof entry !== 'object' || entry === null) continue
      const info = entry as { name?: unknown; version?: unknown }
      if (typeof info.name === 'string' && typeof info.version === 'string') {
        out.push({ name: info.name, version: info.version.replace(/^v/u, '') })
      }
    }
  }
  return normalize(out)
}

/** 解析 Gemfile.lock 的缩进依赖行。 */
function parseGemfileLock(content: string): NameVersion[] {
  const out: NameVersion[] = []
  for (const line of content.split('\n')) {
    const match = /^\s{2,}([A-Za-z0-9][A-Za-z0-9_.-]*)\s+\((\d[^)]*)\)\s*$/u.exec(line)
    if (match !== null) out.push({ name: match[1]!, version: match[2]! })
  }
  return normalize(out)
}

/** 解析 renv.lock（R，JSON）。 */
function parseRenvLock(content: string): NameVersion[] {
  const parsed: unknown = JSON.parse(content)
  if (typeof parsed !== 'object' || parsed === null) return []
  const packages = (parsed as { Packages?: unknown }).Packages
  if (typeof packages !== 'object' || packages === null) return []
  const out: NameVersion[] = []
  for (const [name, value] of Object.entries(packages)) {
    if (typeof value !== 'object' || value === null) continue
    const version = (value as { Version?: unknown }).Version
    if (typeof version === 'string') out.push({ name, version })
  }
  return normalize(out)
}

/** 解析 conda environment.yml / .yaml。 */
function parseEnvironmentYml(content: string): NameVersion[] {
  const out: NameVersion[] = []
  let inDependencies = false
  for (const line of content.split('\n')) {
    if (/^dependencies:\s*$/u.test(line)) {
      inDependencies = true
      continue
    }
    if (inDependencies && /^\S/u.test(line)) inDependencies = false
    if (!inDependencies) continue
    const match = /^\s+-\s+([A-Za-z0-9][A-Za-z0-9_.-]*)\s*[=<>~!]+\s*([^\s]+)/u.exec(line)
    if (match !== null) out.push({ name: match[1]!, version: match[2]! })
  }
  return normalize(out)
}

/**
 * 从锁文件内容提取依赖。解析失败时返回空数组，不阻断归档。
 * @param baseName - 锁文件名。
 * @param content - 锁文件文本。
 */
export function parseLockfile(baseName: string, content: string): NameVersion[] {
  try {
    switch (baseName) {
      case 'package-lock.json':
      case 'npm-shrinkwrap.json': return parseNpmLock(content)
      case 'pnpm-lock.yaml': return parsePnpmLock(content)
      case 'yarn.lock': return parseYarnLock(content)
      case 'requirements.txt': return parseRequirements(content)
      case 'Pipfile.lock': return parsePipfileLock(content)
      case 'poetry.lock':
      case 'uv.lock':
      case 'Cargo.lock': return parseTomlPackages(content)
      case 'go.sum': return parseGoSum(content)
      case 'composer.lock': return parseComposerLock(content)
      case 'Gemfile.lock': return parseGemfileLock(content)
      case 'renv.lock': return parseRenvLock(content)
      case 'environment.yml':
      case 'environment.yaml': return parseEnvironmentYml(content)
      default: return []
    }
  } catch {
    return []
  }
}
