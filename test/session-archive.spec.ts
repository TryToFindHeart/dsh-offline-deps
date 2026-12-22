/**
 * 会话日志回溯与副本归档测试。
 * @module test/session-archive.spec
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { DependencyArchiveRuntime } from '../src/archive.ts'
import { resolveConfig } from '../src/config.ts'
import { backfillSessionInstalls, scanSessionInstalls } from '../src/session-archive.ts'

let base: string
let sessionsRoot: string
let archiveRoot: string

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), 'session-backfill-'))
  sessionsRoot = path.join(base, 'sessions', '--workspace--', 'session-test-1')
  archiveRoot = path.join(base, 'archive')
  await mkdir(sessionsRoot, { recursive: true })
})

afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

/** 构造一个 zstd 压缩的会话日志。 */
function makeLog(events: readonly unknown[]): Buffer {
  return zstdCompressSync(events.map(event => JSON.stringify(event)).join('\n') + '\n')
}

describe('session install scan', () => {
  it('提取 pwsh tool/call 中的安装命令与 workdir', async () => {
    const projectDir = path.join(base, 'downloaded')
    await mkdir(projectDir, { recursive: true })
    const events = [
      {
        type: 'tool/call',
        time: Date.now(),
        data: {
          turn: 1,
          step: 1,
          name: 'pwsh',
          arguments: JSON.stringify({ command: 'npm install marked markdown-it xmind', workdir: projectDir }),
        },
      },
      { type: 'tool/result', time: Date.now(), data: {} },
    ]
    await writeFile(path.join(sessionsRoot, 'session.v4.jsonl.zstd'), makeLog(events))
    const scan = await scanSessionInstalls({ sessionsRoot })
    expect(scan.scannedSessions).toBe(1)
    expect(scan.installs).toHaveLength(1)
    expect(scan.installs[0]!.ecosystem).toBe('npm')
    expect(scan.installs[0]!.cwd).toBe(projectDir)
    expect(scan.installs[0]!.sessionId).toBe('session-test-1')
  })

  it('从 Set-Location -LiteralPath $dir 解析实际安装目录', async () => {
    const projectDir = path.join(base, '_dep-test')
    await mkdir(projectDir, { recursive: true })
    const command = [
      `$dir = '${projectDir}'`,
      'New-Item -ItemType Directory -Force -Path $dir | Out-Null',
      'Set-Location -LiteralPath $dir',
      'npm install marked markdown-it xmind',
    ].join('\n')
    const events = [
      { type: 'tool/call', time: Date.now(), data: { name: 'pwsh', arguments: JSON.stringify({ command }) } },
    ]
    await writeFile(path.join(sessionsRoot, 'session.v4.jsonl.zstd'), makeLog(events))
    const scan = await scanSessionInstalls({ sessionsRoot })
    expect(scan.installs).toHaveLength(1)
    expect(scan.installs[0]!.cwd).toBe(projectDir)
    expect(scan.installs[0]!.ecosystem).toBe('npm')
  })

  it('按 sinceMs 过滤并跳过非安装命令', async () => {
    const projectDir = path.join(base, 'downloaded')
    await mkdir(projectDir, { recursive: true })
    const now = Date.now()
    const events = [
      { type: 'tool/call', time: now - 10_000, data: { arguments: JSON.stringify({ command: 'npm install old', workdir: projectDir }) } },
      { type: 'tool/call', time: now - 1_000, data: { arguments: JSON.stringify({ command: 'echo hello', workdir: projectDir }) } },
      { type: 'tool/call', time: now, data: { arguments: JSON.stringify({ command: 'pip install requests', workdir: projectDir }) } },
    ]
    await writeFile(path.join(sessionsRoot, 'session.v4.jsonl.zstd'), makeLog(events))
    const scan = await scanSessionInstalls({ sessionsRoot, sinceMs: now - 5_000 })
    expect(scan.installs).toHaveLength(1)
    expect(scan.installs[0]!.ecosystem).toBe('python')
  })
})

describe('session backfill', () => {
  it('把任意目录的 lockfile 拷贝进归档且不影响原目录', async () => {
    const projectDir = path.join(base, 'some-other-directory')
    await mkdir(projectDir, { recursive: true })
    const lock = JSON.stringify({ packages: { 'node_modules/marked': { version: '15.0.0' } } })
    await writeFile(path.join(projectDir, 'package-lock.json'), lock)
    const events = [
      {
        type: 'tool/call',
        time: Date.now(),
        data: { name: 'pwsh', arguments: JSON.stringify({ command: 'npm install marked', workdir: projectDir }) },
      },
    ]
    await writeFile(path.join(sessionsRoot, 'session.v4.jsonl.zstd'), makeLog(events))
    const runtime = new DependencyArchiveRuntime({ config: resolveConfig({ workspaceRoot: base, archiveRoot, offlineVault: false }) })
    const result = await backfillSessionInstalls(runtime, { sessionsRoot })
    expect(result.installsFound).toBe(1)
    expect(result.archivedDirectories).toBe(1)
    const index = await readFile(path.join(archiveRoot, 'index.jsonl'), 'utf8')
    expect(index).toContain('"name":"marked"')
    expect(await readFile(path.join(projectDir, 'package-lock.json'), 'utf8')).toBe(lock)
  })

  it('不同目录的同名 lockfile 各自保留独立副本', async () => {
    const dirA = path.join(base, 'alpha')
    const dirB = path.join(base, 'beta')
    await mkdir(dirA, { recursive: true })
    await mkdir(dirB, { recursive: true })
    const lockA = JSON.stringify({ packages: { 'node_modules/marked': { version: '15.0.0' } } })
    const lockB = JSON.stringify({ packages: { 'node_modules/sharp': { version: '0.34.0' } } })
    await writeFile(path.join(dirA, 'package-lock.json'), lockA)
    await writeFile(path.join(dirB, 'package-lock.json'), lockB)
    const events = [
      { type: 'tool/call', time: Date.now(), data: { name: 'pwsh', arguments: JSON.stringify({ command: 'npm install marked', workdir: dirA }) } },
      { type: 'tool/call', time: Date.now(), data: { name: 'pwsh', arguments: JSON.stringify({ command: 'npm install sharp', workdir: dirB }) } },
    ]
    await writeFile(path.join(sessionsRoot, 'session.v4.jsonl.zstd'), makeLog(events))
    const runtime = new DependencyArchiveRuntime({ config: resolveConfig({ workspaceRoot: base, archiveRoot, offlineVault: false }) })
    const result = await backfillSessionInstalls(runtime, { sessionsRoot })
    expect(result.archivedDirectories).toBe(2)
    const archivedPaths = result.lockfiles.map(item => item.archivedPath)
    expect(new Set(archivedPaths).size).toBe(2)
    for (const archivedPath of archivedPaths) expect(archivedPath).not.toContain('/')
    expect(archivedPaths.some(item => item.startsWith('alpha-') && item.endsWith('package-lock.json'))).toBe(true)
    expect(archivedPaths.some(item => item.startsWith('beta-') && item.endsWith('package-lock.json'))).toBe(true)
    const index = await readFile(path.join(archiveRoot, 'index.jsonl'), 'utf8')
    expect(index).toContain('"name":"marked"')
    expect(index).toContain('"name":"sharp"')
  })

  it('没有 lockfile 的目录被跳过且不报错', async () => {
    const projectDir = path.join(base, 'global-install')
    await mkdir(projectDir, { recursive: true })
    const events = [
      {
        type: 'tool/call',
        time: Date.now(),
        data: { name: 'pwsh', arguments: JSON.stringify({ command: 'npm install -g some-tool', workdir: projectDir }) },
      },
    ]
    await writeFile(path.join(sessionsRoot, 'session.v4.jsonl.zstd'), makeLog(events))
    const runtime = new DependencyArchiveRuntime({ config: resolveConfig({ workspaceRoot: base, archiveRoot, offlineVault: false }) })
    const result = await backfillSessionInstalls(runtime, { sessionsRoot })
    expect(result.archivedDirectories).toBe(0)
    expect(result.skipped).toHaveLength(1)
    expect(result.errors).toHaveLength(0)
  })
})
