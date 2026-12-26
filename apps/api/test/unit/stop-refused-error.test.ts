import { describe, expect, it } from 'vitest';

import { AppError } from '../../src/errors/app-error.ts';
import { StopRefusedError } from '../../src/errors/stop-refused-error.ts';

describe('StopRefusedError', () => {
  it.each([
    ['no_run', 'This ticket has no run to stop'],
    ['not_stoppable', 'This ticket has no run that can be stopped'],
  ] as const)('maps %s to a 409 with a fixed message', (refusal, message) => {
    const error = new StopRefusedError({ refusal });

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'invalid_request', statusCode: 409, message });
  });
});
