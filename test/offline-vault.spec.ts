/**
 * 离线依赖包仓库测试：解析、校验、cacache 写入与离线安装说明。
 * @module test/offline-vault.spec
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { materializeOfflineVault, parseNpmLockPackages, parsePnpmLockPackages } from '../src/offline-vault.ts'

let base: string

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), 'offline-vault-'))
})

afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

const integrityOf = (data: Buffer): string => `sha512-${createHash('sha512').update(data).digest('base64')}`

describe('lockfile resolution parsing', () => {
  it('extracts npm tarball URLs and integrity values', () => {
    const lock = JSON.stringify({
      packages: {
        '': { name: 'demo', version: '1.0.0' },
        'node_modules/markdown-it': {
          version: '15.2.0',
          resolved: 'https://mirrors.cloud.tencent.com/npm/markdown-it/-/markdown-it-15.2.0.tgz',
          integrity: 'sha512-abc',
        },
        'node_modules/@scope/pkg': {
          version: '1.1.0',
          resolved: 'https://registry.npmjs.org/@scope/pkg/-/pkg-1.1.0.tgz',
          integrity: 'sha512-def',
        },
      },
    })
    const entries = parseNpmLockPackages(lock)
    expect(entries).toHaveLength(2)
    expect(entries[0]?.name).toBe('markdown-it')
    expect(entries[1]?.name).toBe('@scope/pkg')
  })

  it('derives pnpm tarball URLs from package keys', () => {
    const yaml = [
      'lockfileVersion: "9.0"',
      'packages:',
      "  '@babel/runtime@7.29.20':",
      '    resolution: {integrity: sha512-xyz}',
      '  lodash@4.17.21:',
      '    resolution: {integrity: sha512-uvw, tarball: https://mirror/lodash.tgz}',
      'snapshots: {}',
    ].join('\n')
    const entries = parsePnpmLockPackages(yaml, 'https://registry.npmjs.org/')
    expect(entries).toHaveLength(2)
    expect(entries[0]?.resolved).toBe('https://registry.npmjs.org/@babel/runtime/-/runtime-7.29.20.tgz')
    expect(entries[1]?.resolved).toBe('https://mirror/lodash.tgz')
  })
})

describe('offline vault materialization', () => {
  it('writes real tarballs, cacache entries and an offline install guide', async () => {
    const payload = Buffer.from('fake-tarball-content-for-test')
    const integrity = integrityOf(payload)
    const lockPath = path.join(base, 'demo-package-lock.json')
    await writeFile(lockPath, JSON.stringify({
      packages: {
        'node_modules/demo': {
          version: '1.0.0',
          resolved: 'https://registry.npmjs.org/demo/-/demo-1.0.0.tgz',
          integrity,
        },
      },
    }), 'utf8')

    const requested: string[] = []
    const result = await materializeOfflineVault({
      archiveRoot: base,
      lockfilePath: lockPath,
      vaultId: 'demo',
      ecosystem: 'npm',
      fetcher: async (url) => {
        requested.push(url)
        return payload
      },
    })

    expect(result.packageCount).toBe(1)
    expect(result.skipped).toBe(0)
    expect(requested).toEqual(['https://registry.npmjs.org/demo/-/demo-1.0.0.tgz'])
    const tarball = path.join(result.vaultDir, 'npm', 'tarballs', 'demo-1.0.0.tgz')
    expect(await readFile(tarball)).toEqual(payload)
    const indexDir = path.join(result.vaultDir, 'npm', '_cacache', 'index-v5')
    const { readdir } = await import('node:fs/promises')
    const dirs = await readdir(indexDir)
    expect(dirs.length).toBeGreaterThan(0)
    const guide = await readFile(path.join(result.vaultDir, 'OFFLINE-INSTALL.md'), 'utf8')
    expect(guide).toContain('# 离线依赖包仓库')
    expect(guide).toContain('npm ci --offline --cache')
    expect(result.installCommand).toContain('npm ci --offline --cache')
  })

  it('rejects corrupted downloads via integrity check', async () => {
    const lockPath = path.join(base, 'broken-package-lock.json')
    await writeFile(lockPath, JSON.stringify({
      packages: {
        'node_modules/demo': {
          version: '1.0.0',
          resolved: 'https://registry.npmjs.org/demo/-/demo-1.0.0.tgz',
          integrity: integrityOf(Buffer.from('expected')),
        },
      },
    }), 'utf8')
    const result = await materializeOfflineVault({
      archiveRoot: base,
      lockfilePath: lockPath,
      vaultId: 'broken',
      ecosystem: 'npm',
      fetcher: async () => Buffer.from('tampered'),
    })
    expect(result.packageCount).toBe(0)
    expect(result.skipped).toBe(1)
    expect(result.warnings.join(' ')).toContain('integrity mismatch')
  })

  it('materializes a Python wheelhouse through the pip runner', async () => {
    const lockPath = path.join(base, 'requirements.txt')
    await writeFile(lockPath, 'markdown==3.11.4\n', 'utf8')
    const result = await materializeOfflineVault({
      archiveRoot: base,
      lockfilePath: lockPath,
      vaultId: 'py',
      ecosystem: 'python',
      pipRunner: async (args) => {
        const dest = args[2]
        if (dest === undefined) throw new Error('missing dest')
        await mkdir(dest, { recursive: true })
        await writeFile(path.join(dest, 'markdown-3.11.4-py3-none-any.whl'), 'wheel-bytes')
      },
    })
    expect(result.packageCount).toBe(1)
    expect(result.installCommand).toContain('pip install --no-index --find-links')
  })
})
