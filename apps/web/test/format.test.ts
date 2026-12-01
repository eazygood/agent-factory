import { describe, expect, it } from 'vitest';

import { formatClockTime, formatRelativeTime } from '../src/shared/format.ts';

describe('formatRelativeTime', () => {
  it.each([
    [2_000, 'just now'],
    [12_000, '12s ago'],
    [180_000, '3m ago'],
    [7_200_000, '2h ago'],
    [345_600_000, '4d ago'],
  ])('%ims ago reads %s', (elapsedMs, text) => {
    const now = Date.parse('2026-11-30T12:00:00Z');

    expect(formatRelativeTime({ from: new Date(now - elapsedMs).toISOString(), now })).toBe(text);
  });

  it('reads just now when the server clock is ahead of the browser', () => {
    const now = Date.parse('2026-11-30T12:00:00Z');

    expect(formatRelativeTime({ from: new Date(now + 30_000).toISOString(), now })).toBe(
      'just now',
    );
  });
});

describe('formatClockTime', () => {
  it('reads zero-padded 24-hour time in the local time zone', () => {
    const local = new Date(2026, 10, 30, 7, 5, 9);

    expect(formatClockTime({ from: local.toISOString() })).toBe('07:05:09');
  });
});
