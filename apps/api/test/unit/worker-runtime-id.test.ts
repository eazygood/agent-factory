import { describe, expect, it } from 'vitest';

import { workerIdOf } from '../../src/worker/worker-id.ts';

const MAX_PREFIX_LENGTH = 55;

describe('workerIdOf', () => {
  it('gives two workers with the same prefix different ids that start with it', () => {
    const first = workerIdOf({ prefix: 'headless-a' });
    const second = workerIdOf({ prefix: 'headless-a' });

    expect(first).toMatch(/^headless-a-[0-9a-f]+$/);
    expect(second).toMatch(/^headless-a-[0-9a-f]+$/);
    expect(first).not.toBe(second);
  });

  it('falls back to worker-<hex> without a prefix', () => {
    expect(workerIdOf({ prefix: null })).toMatch(/^worker-[0-9a-f]+$/);
  });

  it('accepts the longest prefix and rejects one more character', () => {
    expect(workerIdOf({ prefix: 'a'.repeat(MAX_PREFIX_LENGTH) })).toHaveLength(64);
    expect(() => workerIdOf({ prefix: 'a'.repeat(MAX_PREFIX_LENGTH + 1) })).toThrow(
      /at most 55 characters/,
    );
  });
});
