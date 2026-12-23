/**
 * Minimal, dependency-free REP primitives used by the compatibility tools.
 *
 * The DSH 0.2.x host does not ship `dsh-research-core`, so keeping these
 * helpers here preserves zero runtime dependencies and lets the plugin load
 * on older hosts without a missing peer.
 * @module dsh-offline-deps/rep-core
 */

import { createHash } from 'node:crypto'

/** Supported artifact kinds in a REP record. */
export type ArtifactKind = 'code' | 'env' | 'data' | 'figure' | 'notebook' | 'seed' | 'command'

/** Minimal REP record shape written alongside a compatibility manifest. */
export interface ResearchRecord {
  readonly schemaVersion: 1
  readonly recordId: string
  readonly createdAt: string
  readonly generator: { readonly name: string; readonly version: string }
  readonly snapshots?: readonly unknown[]
  readonly evidence?: readonly unknown[]
  readonly claims?: readonly unknown[]
  readonly artifacts?: readonly { readonly artifactId: string; readonly kind: ArtifactKind; readonly hash: string }[]
  readonly notes?: readonly string[]
}

/** Validation outcome matching the REP contract. */
export interface RepValidationResult {
  readonly ok: boolean
  readonly issues: readonly { readonly code: string; readonly path: string; readonly message: string }[]
}

const ID_PATTERN = /^[a-z][a-z0-9]*-[a-f0-9]{12}$/u
const HASH_REF = /^sha256:[a-f0-9]{64}$/u
const KINDS = new Set<ArtifactKind>(['code', 'env', 'data', 'figure', 'notebook', 'seed', 'command'])

/** Deterministic JSON serialization with sorted object keys. */
export function canonicalJson(value: unknown): string {
  const seen = new Set<object>()
  const walk = (node: unknown): string => {
    if (node === null) return 'null'
    switch (typeof node) {
      case 'boolean': return node ? 'true' : 'false'
      case 'number':
        if (!Number.isFinite(node)) throw new TypeError(`non-finite numbers are not canonicalizable: ${String(node)}`)
        return JSON.stringify(node)
      case 'string': return JSON.stringify(node)
      case 'object': break
      default: throw new TypeError(`${typeof node} is not JSON-serializable`)
    }
    const object = node as object
    if (seen.has(object)) throw new TypeError('cyclic structure is not canonicalizable')
    seen.add(object)
    try {
      if (Array.isArray(object)) return `[${object.map(item => walk(item)).join(',')}]`
      const record = object as Record<string, unknown>
      const keys = Object.keys(record).filter(key => record[key] !== undefined).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      return `{${keys.map(key => `${JSON.stringify(key)}:${walk(record[key])}`).join(',')}}`
    } finally {
      seen.delete(object)
    }
  }
  return walk(value)
}

/** Lowercase SHA-256 hex digest of UTF-8 text or raw bytes. */
export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(typeof input === 'string' ? Buffer.from(input, 'utf8') : input).digest('hex')
}

/** Stable `<prefix>-<12 hex>` identifier derived from canonical JSON parts. */
export function stableId(prefix: string, ...parts: readonly unknown[]): string {
  if (!/^[a-z][a-z0-9]*$/u.test(prefix)) throw new TypeError(`invalid stableId prefix: ${prefix}`)
  return `${prefix}-${sha256Hex(canonicalJson(parts)).slice(0, 12)}`
}

/** Validate the structural invariants of a REP record. */
export function validateRep(value: unknown): RepValidationResult {
  const issues: { code: string; path: string; message: string }[] = []
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, issues: [{ code: 'record.not_object', path: '', message: 'a REP record must be a JSON object' }] }
  }
  const record = value as Record<string, unknown>
  if (record['schemaVersion'] !== 1) issues.push({ code: 'record.schema_version', path: '/schemaVersion', message: 'schemaVersion must be 1' })
  if (typeof record['recordId'] !== 'string' || !ID_PATTERN.test(record['recordId'])) {
    issues.push({ code: 'id.invalid', path: '/recordId', message: 'recordId must match the REP id pattern' })
  }
  for (const key of ['snapshots', 'evidence', 'claims', 'artifacts'] as const) {
    const field = record[key]
    if (field !== undefined && !Array.isArray(field)) {
      issues.push({ code: 'field.not_array', path: `/${key}`, message: `${key} must be an array` })
    }
  }
  const artifacts = Array.isArray(record['artifacts']) ? record['artifacts'] : []
  for (const [index, raw] of artifacts.entries()) {
    const at = `/artifacts/${index}`
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      issues.push({ code: 'artifact.shape', path: at, message: 'artifact must be an object' })
      continue
    }
    const artifact = raw as Record<string, unknown>
    if (typeof artifact['artifactId'] !== 'string' || !ID_PATTERN.test(artifact['artifactId'])) {
      issues.push({ code: 'id.invalid', path: `${at}/artifactId`, message: 'artifactId must match the REP id pattern' })
    }
    if (typeof artifact['kind'] !== 'string' || !KINDS.has(artifact['kind'] as ArtifactKind)) {
      issues.push({ code: 'artifact.kind', path: `${at}/kind`, message: 'artifact.kind is invalid' })
    }
    if (typeof artifact['hash'] !== 'string' || !HASH_REF.test(artifact['hash'])) {
      issues.push({ code: 'hash.invalid', path: `${at}/hash`, message: 'artifact.hash must be a sha256 content address' })
    }
  }
  return { ok: issues.length === 0, issues }
}
