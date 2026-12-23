/**
 * Host API route registration and paginated fuzzy entry queries.
 * @module test/host-api.spec
 */

import { describe, expect, it } from 'vitest'
import { API_PREFIX, filterEntries, mountHostApi, type HostApiOptions } from '../src/host-api.ts'
import type { DependencyEntry } from '../src/archive.ts'

const entries: readonly DependencyEntry[] = [
  { name: 'markdown-it', version: '15.2.0', ecosystem: 'npm', source: 'package-lock.json', archivedPath: 'a.json', lockfileHash: 'h1', capturedAt: '2026-01-01', project: 'session:alpha' },
  { name: 'marked', version: '18.4.4', ecosystem: 'npm', source: 'package-lock.json', archivedPath: 'a.json', lockfileHash: 'h1', capturedAt: '2026-01-01', project: 'session:beta' },
  { name: 'xmind', version: '2.2.33', ecosystem: 'npm', source: 'pnpm-lock.yaml', archivedPath: 'b.yaml', lockfileHash: 'h2', capturedAt: '2026-01-01', project: 'session:alpha' },
  { name: 'xmind', version: '1.2.0', ecosystem: 'python', source: 'requirements.txt', archivedPath: 'c.txt', lockfileHash: 'h3', capturedAt: '2026-01-01', project: 'session:gamma' },
  { name: 'argparse', version: '3.0.5', ecosystem: 'python', source: 'requirements.txt', archivedPath: 'c.txt', lockfileHash: 'h3', capturedAt: '2026-01-01', project: 'session:beta' },
]

describe('filterEntries', () => {
  it('paginates ten rows by default and reports hasMore', () => {
    const many: DependencyEntry[] = Array.from({ length: 25 }, (_, i): DependencyEntry => ({
      name: `pkg-${i}`,
      version: '1.0.0',
      ecosystem: 'npm',
      source: 'package-lock.json',
      archivedPath: 'a.json',
      lockfileHash: 'h1',
      capturedAt: '2026-01-01',
    }))
    const first = filterEntries(many)
    expect(first.entries).toHaveLength(10)
    expect(first.total).toBe(25)
    expect(first.hasMore).toBe(true)
    const last = filterEntries(many, { limit: 10, offset: 20 })
    expect(last.entries.map(e => e.name)).toEqual(['pkg-20', 'pkg-21', 'pkg-22', 'pkg-23', 'pkg-24'])
    expect(last.hasMore).toBe(false)
  })

  it('fuzzy-matches all searchable fields case-insensitively', () => {
    expect(filterEntries(entries, { q: 'MARKDOWN' }).entries.map(e => e.name)).toEqual(['markdown-it'])
    expect(filterEntries(entries, { q: '18.4' }).entries.map(e => e.name)).toEqual(['marked'])
    expect(filterEntries(entries, { q: 'python' }).entries).toHaveLength(2)
    expect(filterEntries(entries, { q: 'pnpm alpha' }).entries.map(e => e.name)).toEqual(['xmind'])
    expect(filterEntries(entries, { q: 'session:beta' }).entries.map(e => e.name)).toEqual(['marked', 'argparse'])
    expect(filterEntries(entries, { q: 'nonexistent' }).total).toBe(0)
  })
})

describe('mountHostApi entries route', () => {
  it('registers the entries endpoint and serves fuzzy paginated rows', async () => {
    const routes: Array<{ path: string; methods: readonly string[]; fetch: (request: Request) => Promise<Response> }> = []
    let injected: ((scope: unknown) => void) | undefined
    const ctx = {
      inject: (_deps: string[], fn: (scope: unknown) => void) => {
        injected = fn
        return () => {}
      },
      effect: (fn: () => unknown) => {
        fn()
        return () => {}
      },
      get: () => undefined,
    }
    const options = {
      config: {},
      dependencyArchive: {
        query: async () => ({ ok: true, entries, total: entries.length, truncated: false }),
      },
    } as unknown as HostApiOptions
    mountHostApi(ctx as never, options)
    const connection = { fetch: { register: (route: (typeof routes)[number]) => { routes.push(route); return () => {} } } }
    injected!({ connection })
    expect(routes.map(r => r.path)).toContain(`${API_PREFIX}/entries`)

    const route = routes.find(r => r.path === `${API_PREFIX}/entries`)!
    const request = (body: unknown) => new Request('http://localhost/api/repro-audit/entries', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const first = await (await route.fetch(request({ limit: 2 }))).json() as { total: number; hasMore: boolean; entries: DependencyEntry[] }
    expect(first.total).toBe(5)
    expect(first.hasMore).toBe(true)
    expect(first.entries).toHaveLength(2)

    const searched = await (await route.fetch(request({ q: 'python', limit: 10 }))).json() as { total: number; entries: DependencyEntry[] }
    expect(searched.total).toBe(2)
    expect(searched.entries.map((e: DependencyEntry) => e.name)).toEqual(['xmind', 'argparse'])

    const bad = await route.fetch(request({ limit: 0 }))
    expect(bad.status).toBe(400)
  })
})
