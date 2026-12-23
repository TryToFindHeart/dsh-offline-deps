/**
 * 从工具执行事件中识别依赖安装命令。
 *
 * 只匹配已知包管理器的安装子命令，避免把普通 shell 命令误判为依赖下载。
 * 事件监听器只负责识别，不执行任何命令。
 * @module dsh-offline-deps/dep-capture
 */

import path from 'node:path'
import type { DependencyEcosystem } from './deps-lockfile.ts'

/** 事件载荷的最小结构化类型，不依赖 dsh-core 的具体类型。 */
export interface ToolExecutionLike {
  readonly name?: string
  readonly arguments?: unknown
  readonly host?: { readonly id?: string; readonly cwd?: string }
}

/** 工具结果的最小结构化类型。 */
export interface ToolResultLike {
  readonly isError?: boolean
}

/** 一次被识别出的依赖安装。 */
export interface CapturedInstall {
  readonly command: string
  readonly ecosystem: DependencyEcosystem
  readonly cwd?: string
}

interface InstallerRule {
  readonly pattern: RegExp
  readonly ecosystem: DependencyEcosystem
}

/** 安装子命令规则，按常见程度排序。 */
const INSTALLER_RULES: readonly InstallerRule[] = [
  { pattern: /\b(?:npm|npm\.cmd)\s+(?:i|install|add|ci)\b/i, ecosystem: 'npm' },
  { pattern: /\bpnpm(?:\.cmd)?\s+(?:i|install|add|fetch)\b/i, ecosystem: 'pnpm' },
  { pattern: /\byarn(?:\.cmd)?\s+(?:add|install)\b/i, ecosystem: 'yarn' },
  { pattern: /\bbun(?:\.cmd)?\s+(?:add|install)\b/i, ecosystem: 'bun' },
  { pattern: /\b(?:pip3?|pip3?\.exe|python\s+-m\s+pip)\s+install\b/i, ecosystem: 'python' },
  { pattern: /\bpoetry(?:\.exe)?\s+(?:add|install)\b/i, ecosystem: 'python' },
  { pattern: /\buv(?:\.exe)?\s+(?:add|pip\s+install|sync)\b/i, ecosystem: 'python' },
  { pattern: /\bcargo(?:\.exe)?\s+(?:add|install|fetch)\b/i, ecosystem: 'rust' },
  { pattern: /\bgo(?:\.exe)?\s+(?:get|mod\s+(?:download|tidy))\b/i, ecosystem: 'go' },
  { pattern: /\bcomposer(?:\.phar|\.exe)?\s+(?:require|install|update)\b/i, ecosystem: 'php' },
  { pattern: /\bbundle(?:\.exe)?\s+(?:add|install)\b/i, ecosystem: 'ruby' },
  { pattern: /\bgem(?:\.exe)?\s+install\b/i, ecosystem: 'ruby' },
]

/** 可能承载命令文本的字段名。 */
const COMMAND_FIELDS = new Set(['command', 'cmd', 'args', 'script', 'arguments', 'shell', 'text'])

/**
 * 递归提取参数对象里的命令文本。
 * @param value - 任意参数值。
 * @param depth - 当前递归深度，防止循环或过深对象。
 */
function extractCommandText(value: unknown, depth = 0): string[] {
  if (depth > 3) return []
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(item => extractCommandText(item, depth + 1))
  if (value !== null && typeof value === 'object') {
    const out: string[] = []
    for (const [key, item] of Object.entries(value)) {
      if (COMMAND_FIELDS.has(key.toLowerCase())) out.push(...extractCommandText(item, depth + 1))
    }
    return out
  }
  return []
}

/**
 * 识别一段文本中的依赖安装命令，返回生态类型。
 * 供事件即时捕获与会话日志回溯共用同一套规则。
 * @param text - 待识别的命令文本。
 */
export function detectInstaller(text: string): DependencyEcosystem | undefined {
  for (const rule of INSTALLER_RULES) {
    if (rule.pattern.test(text)) return rule.ecosystem
  }
  return undefined
}

/** 可能承载工作目录的字段名（pwsh 工具使用 workdir）。 */
const CWD_FIELDS = new Set(['workdir', 'cwd', 'workingdirectory'])

/**
 * 递归提取参数对象里的绝对路径工作目录。
 * @param value - 任意参数值。
 * @param depth - 当前递归深度。
 */
function extractWorkingDirectory(value: unknown, depth = 0): string | undefined {
  if (depth > 3) return undefined
  if (typeof value === 'string') return path.isAbsolute(value) ? value : undefined
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractWorkingDirectory(item, depth + 1)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (!CWD_FIELDS.has(key.toLowerCase())) continue
      const found = extractWorkingDirectory(item, depth + 1)
      if (found !== undefined) return found
    }
  }
  return undefined
}

/**
 * 识别一次工具执行是否为成功的依赖安装命令。
 * @param exec - 工具执行事件载荷。
 * @param result - 工具执行结果。
 * @returns 识别结果，非安装命令返回 undefined。
 */
export function captureInstall(exec: ToolExecutionLike | undefined, result: ToolResultLike | undefined): CapturedInstall | undefined {
  if (exec === undefined || result === undefined) return undefined
  if (result.isError === true) return undefined
  const texts = extractCommandText(exec.arguments)
  for (const text of texts) {
    const ecosystem = detectInstaller(text)
    if (ecosystem === undefined) continue
    // 优先取 arguments.workdir（pwsh 工具的真实执行目录），再退回宿主 cwd。
    const fromArgs = extractWorkingDirectory(exec.arguments)
    const fromHost = typeof exec.host?.cwd === 'string' && exec.host.cwd !== '' ? exec.host.cwd : undefined
    const cwd = fromArgs ?? fromHost
    return {
      command: text,
      ecosystem,
      ...(cwd === undefined ? {} : { cwd }),
    }
  }
  return undefined
}
