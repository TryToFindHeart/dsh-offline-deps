/**
 * 依赖归档、索引与安装命令识别测试。
 * @module test/dependency-archive.spec
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { DependencyArchiveRuntime, renderDependencyPrompt } from '../src/archive.ts'
import { resolveConfig } from '../src/config.ts'
import { captureInstall } from '../src/dep-capture.ts'
import { ecosystemOf, isLockfile, parseLockfile } from '../src/deps-lockfile.ts'
import { filterEntries } from '../src/host-api.ts'
import { clearSessionTitleCache, decorateEntries, formatProjectDisplay, loadSessionTitles } from '../src/session-titles.ts'

let base: string
let workspace: string
let archiveRoot: string

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), 'dep-archive-'))
  workspace = path.join(base, 'workspace')
  archiveRoot = path.join(base, 'archive')
  await mkdir(workspace, { recursive: true })
})

afterEach(async () => {
  await rm(base, { recursive: true, force: true })
  clearSessionTitleCache()
})

const config = () => resolveConfig({ workspaceRoot: workspace, archiveRoot, offlineVault: false })

describe('lockfile parsing', () => {
  it('detects lockfiles and ecosystems', () => {
    expect(isLockfile('package-lock.json')).toBe(true)
    expect(isLockfile('pnpm-lock.yaml')).toBe(true)
    expect(isLockfile('main.ts')).toBe(false)
    expect(ecosystemOf('pnpm-lock.yaml')).toBe('pnpm')
    expect(ecosystemOf('requirements.txt')).toBe('python')
    expect(ecosystemOf('Cargo.lock')).toBe('rust')
  })

  it('parses npm package-lock v3', () => {
    const json = JSON.stringify({
      packages: {
        '': {},
        'node_modules/foo': { version: '1.2.3' },
        'node_modules/@scope/bar': { version: '4.5.6' },
      },
    })
    expect(parseLockfile('package-lock.json', json)).toEqual([
      { name: '@scope/bar', version: '4.5.6' },
      { name: 'foo', version: '1.2.3' },
    ])
  })

  it('parses pnpm v9 lockfiles with quoted keys and peer suffixes', () => {
    const yaml = `lockfileVersion: '9.0'
packages:
  '@anthropic-ai/sdk@0.135.0':
    resolution: {integrity: sha512-x}
  dshmarket@1.88.4(@deepseek-ai/schemastery@3.20.1):
    resolution: {integrity: sha512-y}
  '@scope/name@2.0.0':
    resolution: {integrity: sha512-z}
`
    expect(parseLockfile('pnpm-lock.yaml', yaml)).toEqual([
      { name: '@anthropic-ai/sdk', version: '0.135.0' },
      { name: '@scope/name', version: '2.0.0' },
      { name: 'dshmarket', version: '1.88.4' },
    ])
  })

  it('parses requirements.txt with comments and returns empty on malformed JSON', () => {
    const deps = parseLockfile('requirements.txt', 'requests==2.31.0\n# comment\nflask==2.0.0\n')
    expect(deps.map(dep => dep.name)).toEqual(['flask', 'requests'])
    expect(parseLockfile('package-lock.json', '{bad json')).toEqual([])
  })
})

describe('install capture', () => {
  it('recognizes npm and pip install commands with cwd', () => {
    const npm = captureInstall({ arguments: { command: 'npm install lodash' }, host: { cwd: workspace } }, { isError: false })
    expect(npm?.ecosystem).toBe('npm')
    expect(npm?.cwd).toBe(workspace)
    expect(captureInstall({ arguments: { command: 'pip install requests' } }, { isError: false })?.ecosystem).toBe('python')
  })

  it('prefers arguments.workdir over host cwd', () => {
    const captured = captureInstall(
      { arguments: { command: 'npm install marked', workdir: path.join(base, '_dep-test') }, host: { cwd: workspace } },
      { isError: false },
    )
    expect(captured?.cwd).toBe(path.join(base, '_dep-test'))
    expect(captured?.ecosystem).toBe('npm')
  })

  it('ignores failed commands and unrelated commands', () => {
    expect(captureInstall({ arguments: { command: 'npm install' } }, { isError: true })).toBeUndefined()
    expect(captureInstall({ arguments: { command: 'echo hello' } }, { isError: false })).toBeUndefined()
  })
})

describe('archive runtime', () => {
  it('archives lockfiles and rebuilds the index', async () => {
    await writeFile(
      path.join(workspace, 'package-lock.json'),
      JSON.stringify({ packages: { 'node_modules/foo': { version: '1.0.0' } } }),
    )
    const runtime = new DependencyArchiveRuntime({ config: config() })
    const result = await runtime.archive({})
    expect(result.lockfiles).toHaveLength(1)
    expect(result.total).toBe(1)
    expect(await readFile(path.join(archiveRoot, 'index.jsonl'), 'utf8')).toContain('"name":"foo"')
    expect(await readFile(path.join(archiveRoot, 'archive.json'), 'utf8')).toContain('"totalEntries": 1')
  })

  it('queries, summarizes and renders a session prompt', async () => {
    await writeFile(path.join(workspace, 'requirements.txt'), 'requests==2.31.0\n')
    const runtime = new DependencyArchiveRuntime({ config: config() })
    await runtime.archive({})
    const query = await runtime.query({ name: 'requests' })
    expect(query.total).toBe(1)
    const summary = await runtime.summary()
    expect(summary.exists).toBe(true)
    expect(summary.byEcosystem['python']).toBe(1)
    expect(renderDependencyPrompt(summary)).toContain('index.jsonl')
    expect(renderDependencyPrompt(await new DependencyArchiveRuntime({ config: config() }).summary())).not.toBe('')
  })

  it('tells the agent about hidden entries when the prompt query is truncated', async () => {
    await writeFile(
      path.join(workspace, 'requirements.txt'),
      Array.from({ length: 45 }, (_, index) => `dep${index}==1.0.0`).join('\n'),
    )
    const runtime = new DependencyArchiveRuntime({ config: config() })
    await runtime.archive({})
    const summary = await runtime.summary()
    const query = await runtime.query({ limit: 40 })
    const prompt = renderDependencyPrompt(summary, query.entries)
    expect(prompt).toContain('… and 5 more')
    expect(prompt).toContain('table truncated to the first 40')
  })

  it('deduplicates entries across lockfiles while keeping raw index counts', async () => {
    await mkdir(archiveRoot, { recursive: true })
    const row = (source: string, archivedPath: string) => JSON.stringify({
      name: 'requests',
      version: '2.31.0',
      ecosystem: 'python',
      source,
      archivedPath,
      lockfileHash: 'abc',
      capturedAt: '2026-01-01T00:00:00.000Z',
    })
    await writeFile(path.join(archiveRoot, 'index.jsonl'), [
      row('a/requirements.txt', 'a/requirements.txt'),
      row('b/requirements.txt', 'b/requirements.txt'),
      row('b/requirements.txt', 'b/requirements.txt'),
    ].join('\n') + '\n')
    const runtime = new DependencyArchiveRuntime({ config: config() })
    const summary = await runtime.summary()
    expect(summary.total).toBe(3)
    expect(summary.uniqueTotal).toBe(1)
    expect(summary.lockfiles).toBe(2)
    expect(summary.byEcosystem['python']).toBe(1)
    const query = await runtime.query({ limit: 40 })
    expect(query.total).toBe(1)
    expect(query.rawTotal).toBe(3)
    expect(query.entries).toHaveLength(1)
    const prompt = renderDependencyPrompt(summary, query.entries)
    expect(prompt).toContain('1 unique dependencies (3 raw index rows)')
    expect(prompt).not.toContain('… and')
  })

  it('returns the entire deduplicated index by default without a 200-row cap', async () => {
    await mkdir(archiveRoot, { recursive: true })
    const lines = Array.from({ length: 250 }, (_, i) => JSON.stringify({
      name: `dep${i}`,
      version: '1.0.0',
      ecosystem: 'npm',
      source: 'package-lock.json',
      archivedPath: 'package-lock.json',
      lockfileHash: 'abc',
      capturedAt: '2026-01-01T00:00:00.000Z',
    }))
    await writeFile(path.join(archiveRoot, 'index.jsonl'), lines.join('\n') + '\n')
    const runtime = new DependencyArchiveRuntime({ config: config() })
    const query = await runtime.query()
    expect(query.total).toBe(250)
    expect(query.rawTotal).toBe(250)
    expect(query.entries).toHaveLength(250)
    expect(query.truncated).toBe(false)
  })
})

describe('session titles', () => {
  const sessionId = 'session-ad2ae908-cb5e-475f-b78d-a25886c750c7'

  it('formats the session title plus short session code', () => {
    const titles = new Map([[sessionId, '两张图对得很齐——任务管理']])
    const display = formatProjectDisplay(`session:${sessionId}`, titles)
    expect(display.label).toBe('两张图对得很齐——任务管理 ad2ae9')
    expect(display.full).toBe(`两张图对得很齐——任务管理 · session:${sessionId}`)
    expect(display.sessionCode).toBe('ad2ae9')
  })

  it('falls back to a generic session label when the title is missing', () => {
    const display = formatProjectDisplay(`session:${sessionId}`, new Map())
    expect(display.label).toBe('会话 ad2ae9')
    expect(display.full).toContain(sessionId)
  })

  it('loads titles from session-flow index files and decorates entries', async () => {
    const home = path.join(base, 'home')
    const flow = path.join(home, 'session-flow')
    await mkdir(flow, { recursive: true })
    await writeFile(path.join(flow, 'index---C-Users-29294-Desktop-project-myProject--.json'), JSON.stringify({
      version: 9,
      sessions: { [sessionId]: { id: sessionId, title: '两张图对得很齐——任务管理' } },
    }))
    const prev = process.env['DSH_HOME']
    process.env['DSH_HOME'] = home
    try {
      const titles = await loadSessionTitles()
      expect(titles.get(sessionId)).toBe('两张图对得很齐——任务管理')
      const row = {
        name: 'ajv', version: '6.15.0', ecosystem: 'npm' as const,
        source: 'package-lock.json', archivedPath: 'package-lock.json',
        lockfileHash: 'abc', capturedAt: '2026-01-01T00:00:00.000Z',
        project: `session:${sessionId}`,
      }
      const [decorated] = decorateEntries([row], titles)
      expect(decorated?.projectDisplay.label).toBe('两张图对得很齐——任务管理 ad2ae9')
      const result = filterEntries([row], { q: '两张图' }, 1, titles)
      expect(result.entries).toHaveLength(1)
      expect(result.entries[0]?.projectDisplay.label).toBe('两张图对得很齐——任务管理 ad2ae9')
    } finally {
      if (prev === undefined) delete process.env['DSH_HOME']
      else process.env['DSH_HOME'] = prev
      clearSessionTitleCache()
    }
  })

  it('prefers the live session project cache title over the index snapshot', async () => {
    const home = path.join(base, 'live-home')
    const flow = path.join(home, 'session-flow')
    const live = path.join(home, 'storages', 'session_projcache', 'sessions')
    await mkdir(flow, { recursive: true })
    await mkdir(live, { recursive: true })
    await writeFile(path.join(flow, 'index---C-Users-29294-Desktop-project-myProject--.json'), JSON.stringify({
      sessions: { [sessionId]: { id: sessionId, title: '旧的快照标题' } },
    }))
    await writeFile(path.join(live, `${sessionId}.json`), JSON.stringify({
      record: { rows: { title: { ver: 1, seq: 12, val: '前置提示归档索引依赖' } } },
    }))
    const prev = process.env['DSH_HOME']
    process.env['DSH_HOME'] = home
    try {
      const titles = await loadSessionTitles([`session:${sessionId}`])
      expect(titles.get(sessionId)).toBe('前置提示归档索引依赖')
      const display = formatProjectDisplay(`session:${sessionId}`, titles)
      expect(display.label).toBe('前置提示归档索引依赖 ad2ae9')
    } finally {
      if (prev === undefined) delete process.env['DSH_HOME']
      else process.env['DSH_HOME'] = prev
      clearSessionTitleCache()
    }
  })

  it('derives a title from the session log when the index snapshot is stale', async () => {
    const home = path.join(base, 'fallback-home')
    const logDir = path.join(home, 'sessions', '--workspace--', sessionId)
    await mkdir(logDir, { recursive: true })
    const firstEvent = {
      type: 'agent/inbox/spliced',
      data: {
        inserted: [{
          role: 'user',
          content: [{ type: 'text', text: '你看一下，我们新的会话在前置提示里有没有归档索引依赖' }],
        }],
      },
    }
    await writeFile(path.join(logDir, 'session.v4.jsonl.zstd'), zstdCompressSync(JSON.stringify(firstEvent) + '\n'))
    const prev = process.env['DSH_HOME']
    process.env['DSH_HOME'] = home
    try {
      const titles = await loadSessionTitles([`session:${sessionId}`])
      expect(titles.get(sessionId)).toBe('你看一下，我们新的会话在前置提示里有没有归档索引依赖')
      const display = formatProjectDisplay(`session:${sessionId}`, titles)
      expect(display.label).toBe('你看一下，我们新的会话在前置提示里有没有归档索引依赖 ad2ae9')
    } finally {
      if (prev === undefined) delete process.env['DSH_HOME']
      else process.env['DSH_HOME'] = prev
      clearSessionTitleCache()
    }
  })
})
