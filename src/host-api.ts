/**
 * Host HTTP routes backing the settings-page UI and dynamic reconfiguration.
 *
 * Four exact routes are registered through `connection.fetch.register`:
 *   GET  /api/repro-audit/state   — live config + index summary + dependency rows
 *   POST /api/repro-audit/entries — fuzzy-filtered, paginated dependency rows
 *   POST /api/repro-audit/config  — persist config via configEditor.edit
 *   POST /api/repro-audit/archive — manually archive + index a project
 *
 * Every registration goes through ctx.effect and returns a disposer. Config
 * writes are validated against the known schema keys before persistence so
 * corrupt input fails loudly with a readable error.
 * @module dsh-repro-audit/host-api
 */

import type { Context } from '@deepseek-ai/cordis'
import { DependencyArchiveRuntime, type ArchiveSummary, type DependencyEntry } from './archive.ts'
import { resolveConfig, type Config, type ResolvedConfig } from './config.ts'
import { backfillSessionInstalls } from './session-archive.ts'
import { decorateEntries, loadSessionTitles, type DisplayEntry } from './session-titles.ts'

/** Route prefix shared with the client half. */
export const API_PREFIX = '/api/repro-audit'

/** Config keys the settings page is allowed to write. */
const WRITABLE_KEYS = [
  'enabled', 'root', 'workspaceRoot', 'maxFiles', 'maxDepth', 'maxFileBytes',
  'archiveRoot', 'autoArchive', 'autoArchivePrompt', 'sessionPromptName',
] as const

type WritableKey = typeof WRITABLE_KEYS[number]

/** Snapshot returned by GET /state. */
export interface HostState {
  readonly ok: true
  readonly config: ResolvedConfig
  readonly resolved: {
    readonly root: string
    readonly archiveRoot: string
    readonly indexFile: string
  }
  readonly summary: ArchiveSummary
  readonly entries: readonly DisplayEntry[]
  /** Session-id → title map used to render project labels. */
  readonly sessionTitles?: Readonly<Record<string, string>>
}

/** Options for {@link filterEntries}. */
export interface EntryQueryOptions {
  readonly q?: string
  readonly limit?: number
  readonly offset?: number
}

/** Paginated result returned by POST /entries. */
export interface EntryQueryResult {
  readonly ok: true
  readonly entries: readonly DisplayEntry[]
  /** Deduplicated matches (生态 + 包名 + 版本). */
  readonly total: number
  /** Raw index rows before deduplication. */
  readonly rawTotal: number
  readonly offset: number
  readonly limit: number
  readonly hasMore: boolean
}

/**
 * Fuzzy-match and paginate dependency rows for the settings table.
 * All whitespace-separated terms must appear in the searchable fields.
 * @param entries - deduplicated dependency index.
 * @param options - search text and pagination window.
 * @param rawTotal - raw index row count before deduplication.
 */
export function filterEntries(
  entries: readonly DependencyEntry[],
  options: EntryQueryOptions = {},
  rawTotal = entries.length,
  titles: ReadonlyMap<string, string> = new Map(),
): EntryQueryResult {
  const terms = (options.q ?? '').trim().toLowerCase().split(/\s+/u).filter(Boolean)
  const labeled = decorateEntries(entries, titles)
  const filtered = terms.length === 0
    ? labeled
    : labeled.filter(entry => {
      const haystack = [
        entry.name, entry.version, entry.ecosystem, entry.source, entry.project ?? '',
        entry.projectDisplay.label, entry.projectDisplay.full,
      ].join(' ').toLowerCase()
      return terms.every(term => haystack.includes(term))
    })
  const limit = Math.max(options.limit ?? 10, 1)
  const offset = Math.max(options.offset ?? 0, 0)
  return {
    ok: true,
    entries: filtered.slice(offset, offset + limit),
    total: filtered.length,
    rawTotal,
    offset,
    limit,
    hasMore: offset + limit < filtered.length,
  }
}

/** Options for {@link mountHostApi}. */
export interface HostApiOptions {
  /** Raw config captured at apply time. */
  readonly config: Config
  /** Dependency archive runtime shared with the tools. */
  readonly dependencyArchive: DependencyArchiveRuntime
  /** Called after an archive/config write so the host can refresh the prompt. */
  readonly onChanged?: () => void
}

/**
 * Minimal shape of the web-host `connection` service. It is not declared on
 * the typed Context surface, so it is read through an inject-scoped assertion.
 */
interface HostConnection {
  readonly fetch: {
    register(route: {
      readonly path: string
      readonly methods: readonly string[]
      readonly requestBody: 'buffered' | 'streaming'
      readonly fetch: (request: Request) => Promise<Response>
    }): () => Promise<void>
  }
}

/** Build a JSON Response with an explicit content type. */
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

/** True when a value is a plain object (not null, not array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Validate and pick writable config fields from an untrusted request body.
 * Unknown keys are ignored; wrong types throw a readable error.
 * @param body - parsed request body.
 * @returns the sanitized partial config.
 */
function sanitizeConfig(body: unknown): Partial<Config> {
  if (!isRecord(body)) throw new TypeError('config body must be a JSON object')
  const out: Record<string, unknown> = {}
  for (const key of WRITABLE_KEYS) {
    if (!(key in body)) continue
    const value = body[key]
    switch (key) {
      case 'enabled':
      case 'autoArchive':
      case 'autoArchivePrompt':
        if (typeof value !== 'boolean') throw new TypeError(`${key} must be a boolean`)
        break
      case 'maxFiles':
      case 'maxDepth':
      case 'maxFileBytes':
        if (!Number.isSafeInteger(value) || (value as number) <= 0) throw new TypeError(`${key} must be a positive integer`)
        break
      default:
        if (typeof value !== 'string' || (value as string).trim() === '') throw new TypeError(`${key} must be a non-empty string`)
        break
    }
    out[key] = value
  }
  return out as Partial<Config>
}

/**
 * Mount the three Host routes. Safe to call when `connection` is absent — the
 * inject callback simply never runs, so tests on older hosts stay green.
 * @param ctx - plugin context.
 * @param options - runtime dependencies for the handlers.
 */
export function mountHostApi(ctx: Context, options: HostApiOptions): void {
  const { dependencyArchive } = options
  ctx.inject(['connection'], (scope) => {
    const connection = (scope as Context & { connection: HostConnection }).connection
    const configEditor = typeof ctx.get === 'function' ? ctx.get('configEditor') : undefined
    const entry = (ctx as Context & { fiber?: { entry?: unknown } }).fiber?.entry

    const stateHandler = async (): Promise<Response> => {
      const resolved = resolveConfig(options.config)
      const summary = await dependencyArchive.summary()
      const query = await dependencyArchive.query({ limit: Number.MAX_SAFE_INTEGER })
      const titles = await loadSessionTitles(query.entries.map(entry => entry.project))
      const state: HostState = {
        ok: true,
        config: resolved,
        resolved: {
          root: resolved.root,
          archiveRoot: resolved.archiveRoot,
          indexFile: dependencyArchive.indexFile(),
        },
        summary,
        entries: decorateEntries(query.entries, titles),
        sessionTitles: Object.fromEntries(titles),
      }
      return json(state)
    }

    const configHandler = async (request: Request): Promise<Response> => {
      const patch = sanitizeConfig(await request.json())
      if (Object.keys(patch).length === 0) return json({ ok: false, error: 'no writable config fields supplied' }, 400)
      if (configEditor === undefined || entry === undefined) {
        return json({ ok: false, error: 'configEditor is unavailable on this host' }, 503)
      }
      // Validate the derived config before persisting so a bad value fails loudly.
      resolveConfig({ ...options.config, ...patch })
      await configEditor.edit(entry as never, (current: Record<string, unknown>) => ({ ...current, ...patch }))
      options.onChanged?.()
      return json({ ok: true, applied: patch })
    }

    const entriesHandler = async (request: Request): Promise<Response> => {
      const body = await request.json().catch(() => ({}))
      if (!isRecord(body)) return json({ ok: false, error: 'entries body must be a JSON object' }, 400)
      const q = body['q']
      const limit = body['limit'] ?? 10
      const offset = body['offset'] ?? 0
      if (q !== undefined && typeof q !== 'string') return json({ ok: false, error: 'q must be a string' }, 400)
      if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) {
        return json({ ok: false, error: 'limit must be a positive integer' }, 400)
      }
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
        return json({ ok: false, error: 'offset must be a non-negative integer' }, 400)
      }
      const query = await dependencyArchive.query({ limit: Number.MAX_SAFE_INTEGER })
      const titles = await loadSessionTitles(query.entries.map(entry => entry.project))
      return json(filterEntries(query.entries, {
        ...(q === undefined ? {} : { q }),
        limit,
        offset,
      }, query.rawTotal, titles))
    }

    const archiveHandler = async (request: Request): Promise<Response> => {
      const body = await request.json().catch(() => ({}))
      if (!isRecord(body)) return json({ ok: false, error: 'archive body must be a JSON object' }, 400)
      const path = body['path']
      const projectLabel = body['projectLabel']
      if (path !== undefined && typeof path !== 'string') return json({ ok: false, error: 'path must be a string' }, 400)
      if (projectLabel !== undefined && typeof projectLabel !== 'string') return json({ ok: false, error: 'projectLabel must be a string' }, 400)
      const result = await dependencyArchive.archive({
        ...(path === undefined ? {} : { path: path as string }),
        ...(projectLabel === undefined ? {} : { projectLabel: projectLabel as string }),
      })
      // "Archive now" 同时回放会话日志，把任意目录里的历史下载一并归档。
      const backfill = body['backfill'] === true
        ? await backfillSessionInstalls(dependencyArchive)
        : undefined
      options.onChanged?.()
      return json({ ok: true, result, ...(backfill === undefined ? {} : { backfill }) })
    }

    const backfillHandler = async (request: Request): Promise<Response> => {
      const body = await request.json().catch(() => ({}))
      const scanOptions: { sinceMs?: number } = {}
      if (isRecord(body) && typeof body['days'] === 'number' && Number.isFinite(body['days']) && body['days'] > 0) {
        scanOptions.sinceMs = Date.now() - body['days'] * 24 * 60 * 60 * 1000
      }
      const result = await backfillSessionInstalls(dependencyArchive, scanOptions)
      options.onChanged?.()
      return json({ ok: true, result })
    }

    const routes = [
      { path: `${API_PREFIX}/state`, methods: ['GET'] as const, fetch: stateHandler },
      { path: `${API_PREFIX}/entries`, methods: ['POST'] as const, fetch: entriesHandler },
      { path: `${API_PREFIX}/config`, methods: ['POST'] as const, fetch: configHandler },
      { path: `${API_PREFIX}/archive`, methods: ['POST'] as const, fetch: archiveHandler },
      { path: `${API_PREFIX}/backfill`, methods: ['POST'] as const, fetch: backfillHandler },
    ]
    for (const route of routes) {
      ctx.effect(() => connection.fetch.register({
        path: route.path,
        methods: route.methods,
        requestBody: 'buffered',
        fetch: async (request: Request) => {
          try {
            return await route.fetch(request)
          } catch (error) {
            return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
          }
        },
      }), `repro-audit: ${route.path}`)
    }
  })
}

export type { WritableKey }
