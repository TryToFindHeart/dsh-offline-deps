/**
 * 从工具执行事件中识别依赖安装命令。
 *
 * 只匹配已知包管理器的安装子命令，避免把普通 shell 命令误判为依赖下载。
 * 事件监听器只负责识别，不执行任何命令。
 * @module dsh-repro-audit/dep-capture
 */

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
    for (const rule of INSTALLER_RULES) {
      if (!rule.pattern.test(text)) continue
      const cwd = typeof exec.host?.cwd === 'string' && exec.host.cwd !== '' ? exec.host.cwd : undefined
      return {
        command: text,
        ecosystem: rule.ecosystem,
        ...(cwd === undefined ? {} : { cwd }),
      }
    }
  }
  return undefined
}
