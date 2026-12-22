/**
 * Mount contract: disabled mounts nothing; enabled mounts exactly six tools.
 * @module test/mount.spec
 */

import { describe, expect, it } from 'vitest'
import { apply } from '../src/index.ts'

describe('mount', () => {
  it('honours enabled and registers six unique tools', () => {
    const names: string[] = []
    const makeCtx = (): never =>
      ({
        logger: () => ({ info: () => {}, warn: () => {} }),
        tools: {
          register: (tool: { name: string }) => {
            names.push(tool.name)
          },
        },
        effect: (fn: () => unknown) => {
          fn()
        },
        on: () => () => {},
        inject: () => () => {},
      }) as never
    apply(makeCtx(), { enabled: false })
    expect(names).toEqual([])
    apply(makeCtx(), { enabled: true })
    expect(names).toHaveLength(6)
    expect(new Set(names).size).toBe(6)
    expect(names).toContain('dep_backfill')
  })
})
