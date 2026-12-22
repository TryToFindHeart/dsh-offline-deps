/**
 * 依赖归档、索引与安装命令识别测试。
 * @module test/dependency-archive.spec
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DependencyArchiveRuntime, renderDependencyPrompt } from '../src/archive.ts'
import { resolveConfig } from '../src/config.ts'
import { captureInstall } from '../src/dep-capture.ts'
import { ecosystemOf, isLockfile, parseLockfile } from '../src/deps-lockfile.ts'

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
})
