import { describe, expect, it } from 'vitest';

import { AppError } from '../../src/errors/app-error.ts';
import { ConflictRunRefusedError } from '../../src/errors/conflict-run-refused-error.ts';

describe('ConflictRunRefusedError', () => {
  it.each([
    ['no_conflict', 409, 'There is no conflict to resolve'],
    ['run_active', 409, 'A run is already active'],
    ['daily_limit', 429, 'The repo reached its daily run limit'],
    ['repo_disconnected', 409, 'The repo is not connected'],
  ] as const)('maps %s to status %i with a fixed message', (refusal, statusCode, message) => {
    const error = new ConflictRunRefusedError({ refusal });

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'invalid_request', statusCode, message });
  });
});
