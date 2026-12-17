import { describe, expect, it } from 'vitest';

import { AppError } from '../../src/errors/app-error.ts';
import { RetryRefusedError } from '../../src/errors/retry-refused-error.ts';

describe('RetryRefusedError', () => {
  it.each([
    ['not_failed', 409, 'Only a failed ticket can be retried'],
    ['not_retryable', 409, "This ticket's last run cannot be retried from the dashboard"],
    ['run_active', 409, 'A run is already active'],
    ['daily_limit', 429, 'The repo reached its daily run limit'],
    ['repo_disconnected', 409, 'The repo is not connected'],
  ] as const)('maps %s to status %i with a fixed message', (refusal, statusCode, message) => {
    const error = new RetryRefusedError({ refusal });

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'invalid_request', statusCode, message });
  });
});
