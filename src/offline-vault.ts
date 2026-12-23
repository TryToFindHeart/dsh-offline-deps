/**
 * 离线依赖包仓库（实际包本体归档）。
 *
 * 与 archive.ts 只保存 lockfile 清单不同，本模块根据 lockfile 解析出每个包的
 * 下载地址与完整性校验值，把真实 tarball / wheel 复制到归档目录，同时构造
 * npm 标准 cacache，使离线环境下可以直接执行 `npm ci --offline --cache` 或
 * `pip install --no-index --find-links` 装出可编译使用的依赖。
 * 仅下载并校验包文件，不执行任何项目代码。
 * @module dsh-offline-deps/offline-vault
 */

import { spawn } from 'node:child_process'
import { createHash, timingSafeEqual } from 'node:crypto'
import { appendFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { DependencyEcosystem } from './deps-lockfile.ts'
import { ReproError } from './runtime.ts'

/** 离线包仓库选项。 */
export interface OfflineVaultOptions {
  /** 归档根目录（包含 index.jsonl 的目录）。 */
  readonly archiveRoot: string
  /** 归档目录中的 lockfile 绝对路径。 */
  readonly lockfilePath: string
  /** 归档来源标识，用于命名包仓库目录。 */
  readonly vaultId: string
  readonly ecosystem: DependencyEcosystem
  /** 最多下载多少个包（默认 2000）。 */
  readonly maxPackages?: number
  /** 单包最大字节数（默认 100 MiB）。 */
  readonly maxPackageBytes?: number
  /** 并发下载数（默认 6）。 */
  readonly concurrency?: number
  /** 注入下载器，便于离线测试。 */
  readonly fetcher?: (url: string) => Promise<Buffer>
  /** 注入 pip 调用，便于离线测试。 */
  readonly pipRunner?: (args: readonly string[]) => Promise<void>
}

/** 离线包仓库结果。 */
export interface OfflineVaultResult {
  readonly ok: true
  readonly vaultDir: string
  readonly packageCount: number
  readonly bytes: number
  readonly npmCacheDir?: string
  readonly pipWheelhouseDir?: string
  readonly installCommand: string
  readonly warnings: readonly string[]
  readonly skipped: number
}

/** 一个带完整校验信息的 npm 包条目。 */
interface NpmPackageEntry {
  readonly name: string
  readonly version: string
  readonly resolved: string
  readonly integrity: string
}

const DEFAULT_MAX_PACKAGES = 2000
const DEFAULT_MAX_PACKAGE_BYTES = 100 * 1024 * 1024
const DEFAULT_CONCURRENCY = 6
const FETCH_TIMEOUT_MS = 30_000

/** 校验 integrity 字符串并返回算法与十六进制摘要。 */
function integrityToHex(integrity: string): { algo: string; hex: string } {
  const sep = integrity.indexOf('-')
  if (sep <= 0) throw new ReproError('INVALID_INPUT', `unsupported integrity value: ${integrity}`)
  const algo = integrity.slice(0, sep)
  if (algo !== 'sha512' && algo !== 'sha1') {
    throw new ReproError('INVALID_INPUT', `unsupported integrity algorithm: ${algo}`)
  }
  const raw = Buffer.from(integrity.slice(sep + 1), 'base64')
  if (raw.length !== (algo === 'sha512' ? 64 : 20)) {
    throw new ReproError('INVALID_INPUT', `malformed integrity digest: ${integrity}`)
  }
  return { algo, hex: raw.toString('hex') }
}

/** 用 integrity 校验下载内容，防止缓存污染或传输损坏。 */
function verifyIntegrity(buf: Buffer, integrity: string): boolean {
  const sep = integrity.indexOf('-')
  if (sep <= 0) return false
  const algo = integrity.slice(0, sep)
  if (algo !== 'sha512' && algo !== 'sha1') return false
  const expected = Buffer.from(integrity.slice(sep + 1), 'base64')
  const actual = createHash(algo).update(buf).digest()
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

/** 把包文件按 npm cacache v5 的格式写入，供 `npm ci --offline --cache` 使用。 */
async function putCacache(
  cacheDir: string,
  url: string,
  integrity: string,
  buf: Buffer,
  time: number,
): Promise<void> {
  const { algo, hex } = integrityToHex(integrity)
  const contentPath = path.join(cacheDir, 'content-v2', algo, hex.slice(0, 2), hex.slice(2, 4), hex.slice(4))
  await mkdir(path.dirname(contentPath), { recursive: true })
  try {
    if ((await stat(contentPath)).size === buf.length && verifyIntegrity(await readFile(contentPath), integrity)) {
      // 内容已存在且校验通过，仅补写索引。
    } else {
      await writeFile(contentPath, buf)
    }
  } catch {
    await writeFile(contentPath, buf)
  }
  const key = `make-fetch-happen:request-cache:${url}`
  const keyHash = createHash('sha1').update(key).digest('hex')
  const indexPath = path.join(cacheDir, 'index-v5', keyHash.slice(0, 2), keyHash.slice(2, 4), keyHash.slice(4))
  await mkdir(path.dirname(indexPath), { recursive: true })
  const record = {
    key,
    integrity,
    time,
    size: buf.length,
    metadata: {
      time,
      url,
      reqHeaders: {},
      resHeaders: {
        'cache-control': 'max-age=31536000',
        'content-type': 'application/octet-stream',
        'content-length': String(buf.length),
      },
      options: { compress: true },
    },
  }
  await appendFile(indexPath, `${keyHash}\t${JSON.stringify(record)}\n`, 'utf8')
}

/** 默认下载器：带超时地读取 tarball 字节。 */
async function defaultFetcher(url: string): Promise<Buffer> {
  if (!/^https?:\/\//iu.test(url)) throw new ReproError('INVALID_INPUT', `unsupported tarball URL: ${url}`)
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (!response.ok) throw new ReproError('STORE_ERROR', `HTTP ${response.status} while fetching ${url}`)
  return Buffer.from(await response.arrayBuffer())
}

/** 解析 package-lock.json 中带 resolved 与 integrity 的包。 */
export function parseNpmLockPackages(content: string): NpmPackageEntry[] {
  const parsed = JSON.parse(content) as {
    packages?: Record<string, { version?: string; resolved?: string; integrity?: string }>
  }
  const entries: NpmPackageEntry[] = []
  for (const [key, meta] of Object.entries(parsed.packages ?? {})) {
    if (!key || !meta.resolved || !meta.integrity) continue
    if (!/^https?:\/\//iu.test(meta.resolved)) continue
    entries.push({
      name: key.replace(/^.*node_modules\//u, ''),
      version: meta.version ?? '',
      resolved: meta.resolved,
      integrity: meta.integrity,
    })
  }
  return entries
}

/** 解析 pnpm-lock.yaml 的 packages 块中带 integrity 的包，并推导 tarball 地址。 */
export function parsePnpmLockPackages(content: string, registry: string): NpmPackageEntry[] {
  const lines = content.split(/\r?\n/u)
  const entries: NpmPackageEntry[] = []
  let inPackages = false
  let current: { name: string; version: string } | undefined
  const base = registry.replace(/\/+$/u, '')
  for (const line of lines) {
    if (/^\S/u.test(line)) {
      inPackages = /^packages:\s*$/u.test(line)
      current = undefined
      continue
    }
    if (!inPackages) continue
    const keyMatch = /^ {2}'?([^':]+?)@([^':]+?)'?:\s*$/u.exec(line)
    if (keyMatch) {
      const name = (keyMatch[1] ?? '').replace(/^'/u, '')
      const version = (keyMatch[2] ?? '').replace(/'$/u, '')
      current = { name, version }
      continue
    }
    if (current === undefined) continue
    const resMatch = /resolution:\s*\{([^}]*)\}/u.exec(line)
    if (!resMatch) continue
    const resBody = resMatch[1] ?? ''
    const integrity = /\bintegrity:\s*([^\s,}]+)/u.exec(resBody)?.[1]
    const tarball = /\btarball:\s*([^\s,}]+)/u.exec(resBody)?.[1]
    if (!integrity) continue
    const shortName = current.name.startsWith('@')
      ? current.name.slice(current.name.indexOf('/') + 1)
      : current.name
    const resolved = tarball ?? `${base}/${current.name}/-/${shortName}-${current.version}.tgz`
    entries.push({ name: current.name, version: current.version, resolved, integrity })
  }
  return entries
}

/** 后台执行 pip，并把失败信息读出来。 */
async function defaultPipRunner(args: readonly string[]): Promise<void> {
  const run = (cmd: string, cmdArgs: readonly string[]): Promise<void> => new Promise((resolve, reject) => {
    const child = spawn(cmd, [...cmdArgs], { stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8') })
    child.on('error', reject)
    child.on('close', code => {
      if (code === 0) resolve()
      else reject(new ReproError('STORE_ERROR', `${cmd} ${cmdArgs.join(' ')} exited with ${String(code)}: ${stderr.trim()}`))
    })
  })
  try {
    await run('python', ['-m', 'pip', ...args])
  } catch (error) {
    if (error instanceof ReproError) throw error
    await run('pip', [...args])
  }
}

/** 生成离线安装说明。 */
export function renderInstallGuide(vaultDir: string, npmCacheDir: string | undefined, pipWheelhouseDir: string | undefined, packageCount: number): string {
  const lines = [
    '# 离线依赖包仓库',
    '',
    `本目录保存了 lockfile 对应的 ${packageCount} 个实际依赖包文件，可在完全无网络环境下安装、编译使用。`,
    '',
  ]
  if (npmCacheDir !== undefined) {
    lines.push(
      '## Node.js（npm）',
      '',
      '在含 `package-lock.json` 的项目目录执行：',
      '',
      '```sh',
      `npm ci --offline --cache "${npmCacheDir}"`,
      '```',
      '',
      '`npm/tarballs/` 下同时保留了每个包的 `.tgz` 原件，可直接 `npm install ./npm/tarballs/<包>.tgz`。',
      '',
    )
  }
  if (pipWheelhouseDir !== undefined) {
    lines.push(
      '## Python',
      '',
      '```sh',
      `pip install --no-index --find-links "${pipWheelhouseDir}" -r requirements.txt`,
      '```',
      '',
    )
  }
  lines.push(`仓库位置：${vaultDir}`)
  return `${lines.join('\n')}\n`
}

/** 并发下载并归档 npm 包本体。 */
async function materializeNpm(
  vaultDir: string,
  entries: readonly NpmPackageEntry[],
  options: OfflineVaultOptions,
  maxBytes: number,
  warnings: string[],
): Promise<{ count: number; bytes: number; skipped: number }> {
  const npmDir = path.join(vaultDir, 'npm')
  const tarballDir = path.join(npmDir, 'tarballs')
  const cacheDir = path.join(npmDir, '_cacache')
  await mkdir(tarballDir, { recursive: true })
  await mkdir(cacheDir, { recursive: true })
  const fetcher = options.fetcher ?? defaultFetcher
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY
  const time = Date.now()
  const queue = [...entries]
  let count = 0
  let bytes = 0
  let skipped = 0
  const worker = async (): Promise<void> => {
    while (queue.length > 0) {
      const entry = queue.shift()
      if (entry === undefined) return
      const fileName = `${entry.name.replace(/\//gu, '+')}-${entry.version}.tgz`
      const target = path.join(tarballDir, fileName)
      try {
        let buf: Buffer
        try {
          buf = await readFile(target)
          if (!verifyIntegrity(buf, entry.integrity)) throw new Error('integrity mismatch')
        } catch {
          buf = await fetcher(entry.resolved)
          if (buf.length > maxBytes) throw new ReproError('STORE_ERROR', `package too large (${buf.length} bytes): ${entry.name}`)
          if (!verifyIntegrity(buf, entry.integrity)) throw new ReproError('STORE_ERROR', `integrity mismatch: ${entry.name}`)
          await writeFile(target, buf)
        }
        await putCacache(cacheDir, entry.resolved, entry.integrity, buf, time)
        count++
        bytes += buf.length
      } catch (error) {
        skipped++
        warnings.push(`${entry.name}@${entry.version}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, queue.length)) }, () => worker()))
  return { count, bytes, skipped }
}

/**
 * 为一份已归档的 lockfile 生成离线可用的实际依赖包仓库。
 * @param options - 归档目录、lockfile 路径与可选限制。
 * @returns 包数量、字节数、离线安装命令与告警。
 */
export async function materializeOfflineVault(options: OfflineVaultOptions): Promise<OfflineVaultResult> {
  const safeId = options.vaultId.replace(/[\\/:*?"<>|]/gu, '_')
  const vaultDir = path.join(options.archiveRoot, `${safeId}-packages`)
  const warnings: string[] = []
  const maxPackages = options.maxPackages ?? DEFAULT_MAX_PACKAGES
  const maxBytes = options.maxPackageBytes ?? DEFAULT_MAX_PACKAGE_BYTES
  const content = await readFile(options.lockfilePath, 'utf8')
  const baseName = path.basename(options.lockfilePath).toLowerCase()

  let npmCacheDir: string | undefined
  let pipWheelhouseDir: string | undefined
  let packageCount = 0
  let bytes = 0
  let skipped = 0

  if (baseName.endsWith('package-lock.json')) {
    const entries = parseNpmLockPackages(content).slice(0, maxPackages)
    const result = await materializeNpm(vaultDir, entries, options, maxBytes, warnings)
    packageCount = result.count
    bytes = result.bytes
    skipped = result.skipped
    if (entries.length > maxPackages) warnings.push(`package limit reached (${maxPackages})`)
    npmCacheDir = path.join(vaultDir, 'npm')
  } else if (baseName.endsWith('pnpm-lock.yaml')) {
    const entries = parsePnpmLockPackages(content, 'https://registry.npmjs.org').slice(0, maxPackages)
    const result = await materializeNpm(vaultDir, entries, options, maxBytes, warnings)
    packageCount = result.count
    bytes = result.bytes
    skipped = result.skipped
    if (entries.length > maxPackages) warnings.push(`package limit reached (${maxPackages})`)
    npmCacheDir = path.join(vaultDir, 'npm')
  } else if (baseName.endsWith('requirements.txt') || options.ecosystem === 'python') {
    const wheelDir = path.join(vaultDir, 'pip')
    pipWheelhouseDir = wheelDir
    await mkdir(wheelDir, { recursive: true })
    const runner = options.pipRunner ?? defaultPipRunner
    try {
      await runner(['download', '--dest', wheelDir, '-r', options.lockfilePath])
      const files = await readdir(wheelDir)
      packageCount = files.filter(file => /\.(?:whl|tar\.gz)$/iu.test(file)).length
      bytes = (await Promise.all(files.map(async file => (await stat(path.join(wheelDir, file))).size)))
        .reduce((sum, size) => sum + size, 0)
    } catch (error) {
      warnings.push(`pip download failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  } else {
    warnings.push(`offline package materialization is not supported for ${baseName}`)
  }

  const installCommand = npmCacheDir !== undefined
    ? `npm ci --offline --cache "${npmCacheDir}"`
    : pipWheelhouseDir !== undefined
      ? `pip install --no-index --find-links "${pipWheelhouseDir}" -r requirements.txt`
      : ''
  await mkdir(vaultDir, { recursive: true })
  if (installCommand !== '') {
    await writeFile(path.join(vaultDir, 'OFFLINE-INSTALL.md'),
      renderInstallGuide(vaultDir, npmCacheDir, pipWheelhouseDir, packageCount), 'utf8')
  }
  return {
    ok: true,
    vaultDir,
    packageCount,
    bytes,
    ...(npmCacheDir === undefined ? {} : { npmCacheDir }),
    ...(pipWheelhouseDir === undefined ? {} : { pipWheelhouseDir }),
    installCommand,
    warnings,
    skipped,
  }
}
