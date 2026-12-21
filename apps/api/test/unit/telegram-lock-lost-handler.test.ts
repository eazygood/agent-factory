import { afterEach, describe, expect, it, vi } from 'vitest';

import { createLockLostHandler } from '../../src/telegram-bot/lock-lost-handler.ts';
import type { Logger } from '../../src/types.ts';

describe('the handler for a lost bot lock', () => {
  const exitCodeBefore = process.exitCode;

  afterEach(() => {
    process.exitCode = exitCodeBefore;
  });

  it('logs the loss, exits non-zero and stops the loops', () => {
    const error = vi.fn();
    const logger: Logger = { info: vi.fn(), warn: vi.fn(), error };
    const controller = new AbortController();

    createLockLostHandler({ controller, logger })();

    expect(error).toHaveBeenCalledWith({}, 'telegram bot lost its lock and is stopping');
    expect(process.exitCode).toBe(1);
    expect(controller.signal.aborted).toBe(true);
  });
});
