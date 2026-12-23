/**
 * Optional Zstandard frame decoder for session logs.
 *
 * `node:zlib` only exposes `zstdDecompressSync` on Node 22.15+ / 23.8+ / 24+.
 * Older Node releases still run the plugin: live install capture uses the
 * `tools/result` event and needs no zstd, while session-log backfill degrades
 * gracefully when the runtime lacks native Zstandard support.
 * @module dsh-offline-deps/zstd
 */

import * as zlib from 'node:zlib'

type ZstdDecompressor = (input: Buffer) => Buffer

const native = (zlib as typeof zlib & { zstdDecompressSync?: ZstdDecompressor }).zstdDecompressSync

/** True when the running Node can decode Zstandard session logs. */
export const hasZstdSupport: boolean = typeof native === 'function'

/** Structured runtime capability warning surfaced to the settings page. */
export interface RuntimeWarning {
  readonly code: 'NODE_ZSTD_UNSUPPORTED'
  readonly currentNode: string
  readonly requiredNode: string
  readonly message: string
}

/**
 * Explicit warning when the host Node version is too old to decode session logs.
 * Live install capture via `tools/result` remains available regardless.
 */
export function nodeTooOldWarning(): RuntimeWarning | undefined {
  if (hasZstdSupport) return undefined
  return {
    code: 'NODE_ZSTD_UNSUPPORTED',
    currentNode: process.version,
    requiredNode: '>=22.15',
    message: `Node version too old (${process.version}): session-log backfill requires Node >=22.15; live install archiving still works`,
  }
}

/**
 * Decompress one Zstandard frame, or return undefined when the runtime lacks
 * native Zstandard support.
 * @param input - one complete Zstandard frame.
 */
export function zstdDecompressOrUndefined(input: Buffer): Buffer | undefined {
  return native === undefined ? undefined : native(input)
}
