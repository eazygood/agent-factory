import { describe, expect, it } from 'vitest';

import { timelinePollInterval } from '../src/features/timeline/timeline-poll.ts';

describe('timelinePollInterval', () => {
  it.each([
    ['queued', 1500],
    ['in_progress', 1500],
    ['review', 1500],
    ['done', false],
    ['failed', false],
  ] as const)('%s polls %s', (stage, interval) => {
    expect(timelinePollInterval({ stage })).toBe(interval);
  });

  it('keeps polling until the first load reveals the stage', () => {
    expect(timelinePollInterval({ stage: undefined })).toBe(1500);
  });
});
