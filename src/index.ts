/**
 * `dsh-offline-deps` — reproducibility evidence for a project.
 *
 * Six tools: repro_manifest, repro_check, repro_card, dep_archive, dep_index, dep_backfill.
 * Seven tools: plus dep_vault for real offline-installable package files.
 * An optional system-prompt section advertises the dependency index when present.
 * A tools/result listener auto-archives after successful install commands.
 * Read-only on project code; the only subprocesses are `git rev-parse`/`git status`.
 *
 * Function plugin — no default export.
 * @module dsh-offline-deps
 */

import path from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { DependencyArchiveRuntime, renderDependencyPrompt } from './archive.ts'
import { Config, resolveConfig, type Config as ConfigShape } from './config.ts'
import { captureInstall } from './dep-capture.ts'
import { mountHostApi } from './host-api.ts'
import { OfflineDepsRuntime } from './runtime.ts'
import { nodeTooOldWarning } from './zstd.ts'
import { makeDepArchiveTool, makeDepIndexTool, makeDepBackfillTool, makeDepVaultTool } from './tools/dep-archive.ts'
import { makeReproCardTool } from './tools/repro-card.ts'
import { makeReproCheckTool } from './tools/repro-check.ts'
import { makeReproManifestTool } from './tools/repro-manifest.ts'

/** Cordis plugin name. */
export const name = 'offline-deps'

/** The tool registry is a hard requirement. */
export const inject = ['tools']

export { Config, resolveConfig }
export type { ConfigShape }
export type { ResolvedConfig } from './config.ts'
export { VERSION } from './version.ts'
export { scanProject, isInside } from './scan.ts'
export type { ScanOptions, ScanResult, ScannedCommand, ScannedFile, ScannedSeed } from './scan.ts'
export { buildManifest, compareManifest, gapsOf, levelOf } from './manifest.ts'
export type { DriftFinding, DriftReport, GitEvidence, ManifestArtifact, ReproGap, ReproLevel, ReproManifest } from './manifest.ts'
export { OfflineDepsRuntime, ReproError, gitEvidence } from './runtime.ts'
export type { ManifestResult, OfflineDepsRuntimeOptions, ReproErrorCode } from './runtime.ts'
export { renderDriftMarkdown, renderManifestMarkdown, renderReproSarif } from './report.ts'
export { makeReproManifestTool } from './tools/repro-manifest.ts'
export { makeReproCheckTool } from './tools/repro-check.ts'
export { makeReproCardTool } from './tools/repro-card.ts'
export { makeDepArchiveTool, makeDepIndexTool, makeDepBackfillTool, makeDepVaultTool } from './tools/dep-archive.ts'
export { materializeOfflineVault, parseNpmLockPackages, parsePnpmLockPackages } from './offline-vault.ts'
export type { OfflineVaultOptions, OfflineVaultResult } from './offline-vault.ts'
export { DependencyArchiveRuntime, renderDependencyPrompt } from './archive.ts'
export type { ArchiveResult, ArchiveSummary, DependencyEntry, IndexQueryResult } from './archive.ts'
export { captureInstall } from './dep-capture.ts'
export { detectInstaller } from './dep-capture.ts'
export type { CapturedInstall } from './dep-capture.ts'
export { scanSessionInstalls, backfillSessionInstalls } from './session-archive.ts'
export type { SessionInstall, SessionScanOptions, BackfillResult } from './session-archive.ts'
export { nodeTooOldWarning } from './zstd.ts'
export type { RuntimeWarning } from './zstd.ts'
export { mountHostApi, API_PREFIX } from './host-api.ts'
export type { HostApiOptions, HostState } from './host-api.ts'

/**
 * Mount the six tools plus optional index prompt and auto-archive listener.
 * @param ctx - the plugin context (host).
 * @param config - raw plugin config.
 */
export function apply(ctx: Context, config: ConfigShape): void {
  const resolved = resolveConfig(config)
  const logger = ctx.logger('offline-deps')
  const nodeWarning = nodeTooOldWarning()
  if (nodeWarning !== undefined) logger.warn(nodeWarning.message)
  if (!resolved.enabled) {
    logger.info('disabled: enabled is false — no tools are mounted')
    return
  }
  const runtime = new OfflineDepsRuntime({ config: resolved })
  const dependencyArchive = new DependencyArchiveRuntime({ config: resolved })

  // `section.text` is synchronous; keep a refreshed snapshot of the index summary.
  let promptText = ''
  const refreshPrompt = (): void => {
    void Promise.all([
      dependencyArchive.summary(),
      dependencyArchive.query({ limit: 40 }),
    ]).then(([summary, query]) => {
      promptText = renderDependencyPrompt(summary, query.entries)
    })
  }
  refreshPrompt()

  // Host routes back the settings-page UI (state / config / archive).
  mountHostApi(ctx, { config, dependencyArchive, onChanged: refreshPrompt })

  ctx.effect(() => ctx.tools.register(makeReproManifestTool(runtime)), 'offline-deps: repro_manifest tool')
  ctx.effect(() => ctx.tools.register(makeReproCheckTool(runtime)), 'offline-deps: repro_check tool')
  ctx.effect(() => ctx.tools.register(makeReproCardTool()), 'offline-deps: repro_card tool')
  ctx.effect(() => ctx.tools.register(makeDepArchiveTool(dependencyArchive)), 'offline-deps: dep_archive tool')
  ctx.effect(() => ctx.tools.register(makeDepIndexTool(dependencyArchive)), 'offline-deps: dep_index tool')
  ctx.effect(() => ctx.tools.register(makeDepBackfillTool(dependencyArchive)), 'offline-deps: dep_backfill tool')
  ctx.effect(() => ctx.tools.register(makeDepVaultTool(dependencyArchive)), 'offline-deps: dep_vault tool')

  // Advertise the dependency index in the session when one has been built.
  if (resolved.autoArchivePrompt) {
    ctx.inject(['systemPrompt'], (ctx) => {
      ctx.effect(() => ctx.systemPrompt.section({
        name: resolved.sessionPromptName,
        order: 0,
        text: () => promptText,
      }), 'offline-deps: dependency index prompt')
    })
  }

  // Archive immediately after a successful dependency install command.
  if (resolved.autoArchive) {
    ctx.effect(() => ctx.on('tools/result', (exec, result) => {
      const captured = captureInstall(exec, result)
      if (captured === undefined) return
      // 安装命令的工作目录是会话项目目录，未必落在插件默认 workspaceRoot 内。
      // 直接用它作为归档项目根，避免相对化后越界。
      const cwd = captured.cwd
      const options = cwd !== undefined && path.isAbsolute(cwd)
        ? { path: '.', workspaceRoot: cwd }
        : {}
      void dependencyArchive.archive(options)
        .then(() => { refreshPrompt(); logger.info(`archived dependencies after ${captured.ecosystem} install`) })
        .catch((error: unknown) => {
          logger.warn(`auto-archive failed: ${error instanceof Error ? error.message : String(error)}`)
        })
    }), 'offline-deps: dependency auto archive')
  }
}
