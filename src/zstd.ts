/**
 * Optional Zstandard frame decoder for session logs.
 *
 * `node:zlib` only exposes `zstdDecompressSync` on Node 22.15+ / 23.8+ / 24+.
 * Older Node releases still run the plugin: live install capture uses the
 * `tools/result` event and needs no zstd, while session-log backfill degrades
 * gracefully when the runtime lacks native Zstandard support.
 * @module dsh-repro-audit/zstd
 */

import * as zlib from 'node:zlib'

type ZstdDecompressor = (input: Buffer) => Buffer

const native = (zlib as typeof zlib & { zstdDecompressSync?: ZstdDecompressor }).zstdDecompressSync

/** True when the running Node can decode Zstandard session logs. */
export const hasZstdSupport: boolean = typeof native === 'function'

/**
 * Decompress one Zstandard frame, or return undefined when the runtime lacks
 * native Zstandard support.
 * @param input - one complete Zstandard frame.
 */
export function zstdDecompressOrUndefined(input: Buffer): Buffer | undefined {
  return native === undefined ? undefined : native(input)
}
