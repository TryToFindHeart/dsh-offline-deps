/**
 * `dep_archive` / `dep_index` — 依赖归档与索引工具。
 *
 * dep_archive 把项目中的 lockfile 复制到归档目录并建立索引；
 * dep_index 查询索引中的依赖名与版本，供离线开发复用。
 * @module dsh-repro-audit/tools/dep-archive
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { type ArchiveResult, DependencyArchiveRuntime, type IndexQueryResult } from '../archive.ts'
import type { DependencyEcosystem } from '../deps-lockfile.ts'
import { ReproError } from '../runtime.ts'
import { backfillSessionInstalls } from '../session-archive.ts'
import { ERROR_SCHEMA } from './shared.ts'

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', required: true },
    result: { type: 'json' },
    error: ERROR_SCHEMA,
  },
} as const

const ECOSYSTEMS: readonly DependencyEcosystem[] = [
  'npm', 'pnpm', 'yarn', 'bun', 'python', 'rust', 'go', 'php', 'ruby', 'r', 'unknown',
]

/**
 * 构建 `dep_archive` 工具。
 * @param runtime - 依赖归档运行时。
 * @returns 工具定义。
 */
export function makeDepArchiveTool(runtime: DependencyArchiveRuntime) {
  return defineTool({
    name: 'dep_archive',
    description: [
      'Archive dependency lockfiles of a project and rebuild the offline dependency index (dsh-repro-audit).',
      '',
      'Copies every supported lockfile into the configured archive root, parses package names and versions, and records them in index.jsonl. Use dep_index to look them up later without network access. Project code is never executed.',
    ].join('\n'),
    parameters: {
      path: { type: 'string', description: 'Workspace-relative project directory (default: the workspace root).' },
      projectLabel: { type: 'string', description: 'Optional label to tag indexed dependencies by project.' },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => {
        const result = value as { ok: true; result: ArchiveResult } | { ok: false; error: { code: string; message: string } }
        if (!result.ok) return [{ type: 'text', text: `dep_archive failed (${result.error.code}): ${result.error.message}` }]
        const data = result.result
        const summary = data.lockfiles.map(item => `${item.ecosystem}:${item.dependencyCount}`).join(', ')
        return [{
          type: 'text',
          text: `dep_archive: ${data.total} dependency record(s) from ${data.lockfiles.length} lockfile(s)${summary === '' ? '' : ` (${summary})`}, index at ${data.indexFile}`,
        }]
      },
    },
    async execute(args: unknown) {
      const request = args as { path?: string; projectLabel?: string }
      try {
        const result = await runtime.archive({
          ...(request.path === undefined ? {} : { path: request.path }),
          ...(request.projectLabel === undefined ? {} : { projectLabel: request.projectLabel }),
        })
        return { ok: true as const, result: result as never }
      } catch (error) {
        if (error instanceof ReproError) return { ok: false as const, error: { code: error.code, message: error.message } }
        throw error
      }
    },
  })
}

/**
 * 构建 `dep_index` 工具。
 * @param runtime - 依赖归档运行时。
 * @returns 工具定义。
 */
export function makeDepIndexTool(runtime: DependencyArchiveRuntime) {
  return defineTool({
    name: 'dep_index',
    description: [
      'Look up archived dependencies by name or ecosystem (dsh-repro-audit).',
      '',
      'Reads the offline dependency index built by dep_archive and returns names, versions and source lockfiles. Use it before writing code in an offline environment so you do not have to guess versions or fetch packages again.',
    ].join('\n'),
    parameters: {
      name: { type: 'string', description: 'Case-insensitive substring of a package name.' },
      ecosystem: { type: 'string', enum: [...ECOSYSTEMS], description: 'Limit results to one ecosystem.' },
      limit: { type: 'number', description: 'Maximum number of entries to return (default 200).' },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => {
        const result = value as { ok: true; result: IndexQueryResult } | { ok: false; error: { code: string; message: string } }
        if (!result.ok) return [{ type: 'text', text: `dep_index failed (${result.error.code}): ${result.error.message}` }]
        const data = result.result
        const lines = data.entries.map(entry => `${entry.ecosystem}:${entry.name}@${entry.version} (${entry.archivedPath})`)
        const header = `dep_index: ${data.total} match(es)${data.truncated ? `, showing ${data.entries.length}` : ''}`
        return [{ type: 'text', text: lines.length === 0 ? header : `${header}\n${lines.join('\n')}` }]
      },
    },
    async execute(args: unknown) {
      const request = args as { name?: string; ecosystem?: DependencyEcosystem; limit?: number }
      try {
        const result = await runtime.query({
          ...(request.name === undefined ? {} : { name: request.name }),
          ...(request.ecosystem === undefined ? {} : { ecosystem: request.ecosystem }),
          ...(request.limit === undefined ? {} : { limit: request.limit }),
        })
        return { ok: true as const, result: result as never }
      } catch (error) {
        if (error instanceof ReproError) return { ok: false as const, error: { code: error.code, message: error.message } }
        throw error
      }
    },
  })
}

/**
 * 构建 `dep_backfill` 工具。
 * 从会话日志回放历史下载行为，把任意目录里的依赖 lockfile 归档一份副本。
 * @param runtime - 依赖归档运行时。
 */
export function makeDepBackfillTool(runtime: DependencyArchiveRuntime) {
  return defineTool({
    name: 'dep_backfill',
    description: [
      'Backfill dependency archives from DSH session logs (dsh-repro-audit).',
      '',
      'Replays past install commands recorded in session logs, locates their working directories and copies any lockfile found there into the archive. Use this after installing dependencies in another directory or session and forgetting to archive them. Never executes commands or modifies the original directories.',
    ].join('\n'),
    parameters: {
      days: { type: 'number', description: 'Only replay installs from the last N days (default: all retained sessions).' },
    },
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => {
        const result = value as { ok: true; result: { scannedSessions: number; installsFound: number; archivedDirectories: number; errors: readonly string[] } } | { ok: false; error: { code: string; message: string } }
        if (!result.ok) return [{ type: 'text', text: `dep_backfill failed (${result.error.code}): ${result.error.message}` }]
        const data = result.result
        return [{
          type: 'text',
          text: `dep_backfill: scanned ${data.scannedSessions} session(s), found ${data.installsFound} install(s), archived ${data.archivedDirectories} lockfile(s)${data.errors.length === 0 ? '' : `, ${data.errors.length} error(s)`}`,
        }]
      },
    },
    async execute(args: unknown) {
      const request = args as { days?: number }
      try {
        const result = await backfillSessionInstalls(runtime, {
          ...(request.days === undefined ? {} : { sinceMs: Date.now() - request.days * 24 * 60 * 60 * 1000 }),
        })
        return { ok: true as const, result: result as never }
      } catch (error) {
        if (error instanceof ReproError) return { ok: false as const, error: { code: error.code, message: error.message } }
        throw error
      }
    },
  })
}
