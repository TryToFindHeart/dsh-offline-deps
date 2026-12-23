/**
 * Explicit Node-version warning when the runtime lacks native zstd decoding.
 * @module test/node-compat-warning.spec
 */

import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.doUnmock('node:zlib')
  vi.resetModules()
})

/** Load the plugin modules against a Node 18-like `node:zlib` without zstd. */
async function loadOnLegacyZlib() {
  vi.resetModules()
  vi.doMock('node:zlib', async () => {
    const actual = await vi.importActual<Record<string, unknown>>('node:zlib')
    const { zstdDecompressSync: _removed, ...rest } = actual
    // Keep the export key so Vitest accepts the partial mock, but leave it undefined.
    return { ...rest, zstdDecompressSync: undefined, default: { ...rest, zstdDecompressSync: undefined } }
  })
  const [zstd, sessionArchive, hostApi] = await Promise.all([
    import('../src/zstd.ts'),
    import('../src/session-archive.ts'),
    import('../src/host-api.ts'),
  ])
  return { zstd, sessionArchive, hostApi }
}

describe('Node version compatibility warning', () => {
  it('reports an explicit outdated-Node warning with version details', async () => {
    const { zstd, sessionArchive } = await loadOnLegacyZlib()
    expect(zstd.hasZstdSupport).toBe(false)
    const warning = zstd.nodeTooOldWarning()
    expect(warning).toBeDefined()
    expect(warning!.code).toBe('NODE_ZSTD_UNSUPPORTED')
    expect(warning!.currentNode).toBe(process.version)
    expect(warning!.requiredNode).toBe('>=22.15')
    expect(warning!.message).toContain('Node version too old')
    expect(warning!.message).toContain('>=22.15')
    expect(warning!.message).toContain('live install archiving still works')

    const scan = await sessionArchive.scanSessionInstalls()
    expect(scan.installs).toEqual([])
    expect(scan.errors[0]).toContain('Node version too old')
  })

  it('surfaces runtimeWarnings on /state and /backfill for the settings page', async () => {
    const { hostApi } = await loadOnLegacyZlib()
    const routes: Array<{ path: string; fetch: (request: Request) => Promise<Response> }> = []
    const services: Record<string, unknown> = {}
    let onService: ((name: string) => void) | undefined
    const ctx = {
      get: (name: string) => services[name],
      effect: (fn: () => unknown) => { fn(); return () => {} },
      on: (_event: string, fn: (name: string) => void) => { onService = fn; return () => {} },
    }
    const options = {
      config: {},
      dependencyArchive: {
        query: async () => ({ ok: true, entries: [], total: 0, truncated: false }),
        summary: async () => ({ total: 0, uniqueTotal: 0, lockfiles: 0, indexFile: '' }),
        indexFile: () => 'index.json',
      },
    } as unknown as Parameters<typeof hostApi.mountHostApi>[1]
    hostApi.mountHostApi(ctx as never, options)
    services.connection = {
      fetch: { register: (route: (typeof routes)[number]) => { routes.push(route); return () => {} } },
    }
    onService!('connection')

    const stateResponse = await routes.find(r => r.path === `${hostApi.API_PREFIX}/state`)!.fetch(
      new Request('http://localhost/api/offline-deps/state'),
    )
    const state = await stateResponse.json() as { ok?: boolean; error?: string; runtimeWarnings?: Array<{ code: string; currentNode: string; requiredNode: string }> }
    expect(state.ok, state.error).toBe(true)
    expect(state.runtimeWarnings).toHaveLength(1)
    expect(state.runtimeWarnings![0]?.code).toBe('NODE_ZSTD_UNSUPPORTED')
    expect(state.runtimeWarnings![0]?.currentNode).toBe(process.version)
    expect(state.runtimeWarnings![0]?.requiredNode).toBe('>=22.15')

    const backfill = await (await routes.find(r => r.path === `${hostApi.API_PREFIX}/backfill`)!.fetch(
      new Request('http://localhost/api/offline-deps/backfill', { method: 'POST', body: '{}' }),
    )).json() as { runtimeWarnings: Array<{ code: string }> }
    expect(backfill.runtimeWarnings).toHaveLength(1)
    expect(backfill.runtimeWarnings[0]?.code).toBe('NODE_ZSTD_UNSUPPORTED')
  })
})
