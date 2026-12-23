import { describe, expect, it } from 'vitest';
import { evaluateReproAuditV2 } from '../src/v2-repro-contract.js';

describe('dsh-offline-deps v2 REP contract audit', () => {
  it('identifies missing reproducibility prerequisites deterministically', () => {
    const res = evaluateReproAuditV2({
      hasLockfile: true,
      hasFixedRandomSeed: false,
      hasDataAvailabilityStatement: true,
      hasReproScript: false,
    });
    expect(res.passed).toBe(false);
    expect(res.missing).toEqual(['fixed_random_seed', 'reproduction_script']);
  });
});
