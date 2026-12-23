/**
 * Resolve human-readable session names for dependency index rows.
 *
 * Session-archived lockfiles are tagged with `session:<session-id>`, while the
 * live conversation titles live in DSH's session project cache. Older or
 * missing titles fall back to the session-flow index and then to the first
 * user message in the compressed session log. The module formats a project
 * label ("<title> <short code>") for the settings table.
 * @module dsh-offline-deps/session-titles
 */

import { open, readdir, readFile, stat } from 'node:fs/promises'
import { zstdDecompressOrUndefined } from './zstd.ts'
import os from 'node:os'
import path from 'node:path'
import type { DependencyEntry } from './archive.ts'

/** Rendered project label for a table row. */
export interface ProjectDisplay {
  /** Compact label shown in the table. */
  readonly label: string
  /** Full text used for the tooltip and clipboard copy. */
  readonly full: string
  /** Short session code, when the project is a session tag. */
  readonly sessionCode?: string
}

/** A dependency entry enriched with a rendered project label. */
export interface DisplayEntry extends DependencyEntry {
  readonly projectDisplay: ProjectDisplay
}

/** Cache of session-flow titles; bounded and time-limited. */
interface TitleCache {
  readonly at: number
  readonly titles: ReadonlyMap<string, string>
}

const CACHE_TTL_MS = 30_000
const MAX_INDEX_FILES = 64
const MAX_TITLES = 4_000
const MAX_SESSION_DIRS = 64
const MAX_FALLBACK_PER_LOAD = 32
const MAX_DERIVED_TITLES = 256
const MAX_LOG_PREFIX_BYTES = 512 * 1024
const MAX_LIVE_TITLE_FILES = 256
const MAX_LIVE_TITLE_BYTES = 16 * 1024 * 1024
const MAX_DERIVED_TITLE_CHARS = 80
const ZSTD_MAGIC = 0xfd2fb528
const SESSION_TAG = /^(?:session:)?(session-[0-9a-f]{8}-[0-9a-f-]+)$/i
const MAX_LABEL_TITLE_CHARS = 80
const SHORT_CODE_CHARS = 6

let cache: TitleCache | undefined
const derived = new Map<string, string>()

/** DSH home directory, honoring explicit overrides. */
function dshHome(): string {
  const env = process.env as Record<string, string | undefined>
  if (env['DSH_HOME'] && env['DSH_HOME'].trim() !== '') return path.resolve(env['DSH_HOME'])
  return path.join(os.homedir(), '.dsh')
}

/** Read the live title from `~/.dsh/storages/session_projcache/sessions/<id>.json`. */
async function readLiveTitle(file: string): Promise<string | undefined> {
  try {
    const { size } = await stat(file)
    if (size === 0 || size > MAX_LIVE_TITLE_BYTES) return undefined
    const parsed = JSON.parse(await readFile(file, 'utf8')) as {
      record?: { rows?: { title?: { val?: unknown } } }
      title?: { val?: unknown }
    }
    const value = parsed.record?.rows?.title?.val ?? parsed.title?.val
    if (typeof value !== 'string' || value.trim() === '') return undefined
    return value.trim()
  } catch {
    return undefined
  }
}

/**
 * Load session titles from DSH's live project cache, the session-flow index,
 * and (when needed) compressed session logs. Results are cached for 30 seconds;
 * unreadable files are skipped.
 * @param neededProjects - optional project tags to resolve beyond the index.
 */
export async function loadSessionTitles(neededProjects?: Iterable<string | undefined>): Promise<ReadonlyMap<string, string>> {
  if (cache !== undefined && Date.now() - cache.at < CACHE_TTL_MS) return cache.titles
  const dir = path.join(dshHome(), 'session-flow')
  const titles = new Map<string, string>()
  let files: string[]
  try {
    files = await readdir(dir)
  } catch {
    files = []
  }
  const candidates = files.filter(name => name.startsWith('index') && name.endsWith('.json')).slice(0, MAX_INDEX_FILES)
  for (const name of candidates) {
    if (titles.size >= MAX_TITLES) break
    try {
      const raw = await readFile(path.join(dir, name), 'utf8')
      const parsed = JSON.parse(raw) as { sessions?: Record<string, { id?: unknown; title?: unknown }> }
      const sessions = parsed.sessions
      if (!sessions || typeof sessions !== 'object') continue
      for (const [key, value] of Object.entries(sessions)) {
        if (titles.size >= MAX_TITLES) break
        if (!value || typeof value !== 'object') continue
        const title = value.title
        if (typeof title !== 'string' || title.trim() === '') continue
        const id = typeof value.id === 'string' ? value.id : key
        const normalized = id.replace(/^session:/, '')
        if (SESSION_TAG.test(normalized)) titles.set(normalized, title.trim())
      }
    } catch {
      // One corrupt index must not hide the other workspaces.
    }
  }
  for (const [id, title] of derived) titles.set(id, title)
  const liveDir = path.join(dshHome(), 'storages', 'session_projcache', 'sessions')
  const wanted = new Set<string>()
  if (neededProjects !== undefined) {
    for (const project of neededProjects) {
      if (typeof project !== 'string') continue
      const match = SESSION_TAG.exec(project.trim())
      if (match?.[1]) wanted.add(match[1])
    }
  }
  if (wanted.size > 0) {
    for (const id of wanted) {
      const title = await readLiveTitle(path.join(liveDir, `${id}.json`))
      if (title !== undefined) titles.set(id, title)
    }
  } else {
    let names: string[]
    try {
      names = (await readdir(liveDir))
        .filter(name => name.startsWith('session-') && name.endsWith('.json'))
        .slice(0, MAX_LIVE_TITLE_FILES)
    } catch {
      names = []
    }
    for (const name of names) {
      const id = name.slice(0, -'.json'.length)
      if (!SESSION_TAG.test(id)) continue
      const title = await readLiveTitle(path.join(liveDir, name))
      if (title !== undefined) titles.set(id, title)
    }
  }
  if (neededProjects !== undefined) {
    const missing: string[] = []
    const seen = new Set<string>()
    for (const project of neededProjects) {
      if (typeof project !== 'string' || seen.has(project)) continue
      seen.add(project)
      const match = SESSION_TAG.exec(project.trim())
      const id = match?.[1]
      if (typeof id !== 'string' || titles.has(id)) continue
      missing.push(id)
      if (missing.length >= MAX_FALLBACK_PER_LOAD) break
    }
    for (const id of missing) {
      const title = await deriveTitleFromSessionLog(id)
      if (title === undefined) continue
      if (derived.size >= MAX_DERIVED_TITLES) {
        const oldest = derived.keys().next().value
        if (oldest !== undefined) derived.delete(oldest)
      }
      derived.set(id, title)
      titles.set(id, title)
    }
  }
  cache = { at: Date.now(), titles }
  return titles
}

/** Clear the cached session titles (useful for tests). */
export function clearSessionTitleCache(): void {
  cache = undefined
  derived.clear()
}

/** Return complete Zstandard frames found in a bounded log prefix. */
function completeZstdFrames(buffer: Buffer): Buffer[] {
  const frames: Buffer[] = []
  let offset = 0
  while (offset + 4 <= buffer.length) {
    const start = offset
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) break
    offset += 4
    if (offset >= buffer.length) break
    const descriptor = buffer.readUInt8(offset++)
    if ((descriptor & 0x18) !== 0) break
    const sizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 0x20) !== 0
    const checksum = (descriptor & 0x04) !== 0
    const dictionaryFlag = descriptor & 0x03
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const sizeBytes = sizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << sizeFlag
    const headerBytes = (singleSegment ? 0 : 1) + dictionaryBytes + sizeBytes
    if (offset + headerBytes > buffer.length) break
    offset += headerBytes
    let complete = true
    for (;;) {
      if (offset + 3 > buffer.length) { complete = false; break }
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 0x03
      const blockSize = blockHeader >>> 3
      if (blockType === 0x03) { complete = false; break }
      const payloadBytes = blockType === 0x01 ? 1 : blockSize
      if (offset + payloadBytes > buffer.length) { complete = false; break }
      offset += payloadBytes
      if (lastBlock) break
    }
    if (!complete) break
    if (checksum) {
      if (offset + 4 > buffer.length) break
      offset += 4
    }
    frames.push(buffer.subarray(start, offset))
  }
  return frames
}

/** Extract the first coherent user text from a decompressed session-log prefix. */
function firstUserMessageTitle(text: string): string | undefined {
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    let event: unknown
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (!event || typeof event !== 'object') continue
    const data = (event as { data?: unknown }).data
    if (!data || typeof data !== 'object') continue
    const messages: unknown[] = []
    const record = data as { inserted?: unknown; content?: unknown; role?: unknown }
    if (Array.isArray(record.inserted)) messages.push(...record.inserted)
    if (Array.isArray(record.content)) messages.push(record)
    for (const message of messages) {
      if (!message || typeof message !== 'object') continue
      const role = (message as { role?: unknown }).role
      if (role !== undefined && role !== 'user') continue
      const parts = (message as { content?: unknown }).content
      if (!Array.isArray(parts)) continue
      for (const part of parts) {
        if (!part || typeof part !== 'object') continue
        const item = part as { type?: unknown; text?: unknown }
        if (item.type !== 'text' || typeof item.text !== 'string') continue
        const normalized = item.text.replace(/\s+/gu, ' ').trim()
        if (normalized === '') continue
        return Array.from(normalized).length > MAX_DERIVED_TITLE_CHARS
          ? Array.from(normalized).slice(0, MAX_DERIVED_TITLE_CHARS).join('')
          : normalized
      }
    }
  }
  return undefined
}

/** Derive a title from `~/.dsh/sessions/<workspace>/<session-id>/session.v4.jsonl.zstd`. */
async function deriveTitleFromSessionLog(sessionId: string): Promise<string | undefined> {
  if (!SESSION_TAG.test(sessionId)) return undefined
  const root = path.join(dshHome(), 'sessions')
  let workspaces: string[]
  try {
    workspaces = (await readdir(root, { withFileTypes: true }))
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
      .slice(0, MAX_SESSION_DIRS)
  } catch {
    return undefined
  }
  for (const workspace of workspaces) {
    const logFile = path.join(root, workspace, sessionId, 'session.v4.jsonl.zstd')
    let handle: Awaited<ReturnType<typeof open>> | undefined
    try {
      handle = await open(logFile, 'r')
      const buffer = Buffer.alloc(MAX_LOG_PREFIX_BYTES)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      const frames = completeZstdFrames(buffer.subarray(0, bytesRead))
      for (const frame of frames) {
        const plain = zstdDecompressOrUndefined(frame)
        if (plain === undefined) return undefined
        const title = firstUserMessageTitle(plain.toString('utf8'))
        if (title !== undefined) return title
      }
    } catch {
      // Missing or corrupt log for one workspace must not stop the search.
    } finally {
      await handle?.close().catch(() => {})
    }
  }
  return undefined
}

/**
 * Format a project tag for display.
 * Session tags become "<title> <short code>", with the full title and session
 * id preserved in `full` for copying.
 * @param project - raw project tag from the index.
 * @param titles - loaded session titles.
 */
export function formatProjectDisplay(project: string | undefined, titles: ReadonlyMap<string, string>): ProjectDisplay {
  const raw = typeof project === 'string' ? project.trim() : ''
  if (raw === '') return { label: '', full: '' }
  const match = SESSION_TAG.exec(raw)
  const sessionId = match?.[1]
  if (!sessionId) return { label: raw, full: raw }
  const title = titles.get(sessionId) ?? '会话'
  const chars = Array.from(title.replace(/\s+/gu, ' ').trim())
  const labelTitle = chars.length > MAX_LABEL_TITLE_CHARS
    ? chars.slice(0, MAX_LABEL_TITLE_CHARS).join('') + '…'
    : chars.join('')
  const uuid = sessionId.replace(/^session-/i, '')
  const sessionCode = uuid.slice(0, SHORT_CODE_CHARS)
  return {
    label: `${labelTitle} ${sessionCode}`,
    full: `${title} · ${raw}`,
    sessionCode,
  }
}

/** Attach rendered project labels to dependency rows. */
export function decorateEntries(
  entries: readonly DependencyEntry[],
  titles: ReadonlyMap<string, string>,
): readonly DisplayEntry[] {
  return entries.map(entry => ({
    ...entry,
    projectDisplay: formatProjectDisplay(entry.project, titles),
  }))
}
