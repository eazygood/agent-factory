import { describe, expect, it } from 'vitest';

import { MAX_BASE64_CHARS, createPatchCollector } from '../../src/adapters/patch-collector.ts';
import { EXPORT_PATCH_MAX_BYTES } from '../../src/entities/run-constants.ts';

describe('createPatchCollector', () => {
  it('joins the lines it was given, with nothing between them', () => {
    const collector = createPatchCollector({ maxChars: 100 });

    collector.add({ line: 'QUJD' });
    collector.add({ line: 'RA==' });

    expect(collector.text()).toBe('QUJDRA==');
    expect(collector.collectedChars()).toBe(8);
    expect(collector.overflowed()).toBe(false);
  });

  it('holds exactly the limit without overflowing', () => {
    const collector = createPatchCollector({ maxChars: 8 });

    collector.add({ line: 'abcd' });
    collector.add({ line: 'efgh' });

    expect(collector.overflowed()).toBe(false);
    expect(collector.collectedChars()).toBe(8);
  });

  it('overflows on the first line that would pass the limit and keeps nothing of it', () => {
    const collector = createPatchCollector({ maxChars: 10 });

    collector.add({ line: 'abcdefgh' });
    collector.add({ line: 'ijk' });

    expect(collector.overflowed()).toBe(true);
    expect(collector.collectedChars()).toBe(8);
    expect(collector.text()).toBe('abcdefgh');
  });

  it('ignores every line after an overflow, even one that would fit', () => {
    const collector = createPatchCollector({ maxChars: 10 });

    collector.add({ line: 'abcdefgh' });
    collector.add({ line: 'ijk' });
    collector.add({ line: 'x' });
    collector.add({ line: '' });

    expect(collector.collectedChars()).toBe(8);
    expect(collector.text()).toBe('abcdefgh');
  });

  it('allows the base64 text of a patch of exactly the byte cap, and not a character more', () => {
    const bytesPerQuantum = 3;
    const charsPerQuantum = 4;

    expect(MAX_BASE64_CHARS).toBe(
      charsPerQuantum * Math.ceil(EXPORT_PATCH_MAX_BYTES / bytesPerQuantum),
    );
    expect(MAX_BASE64_CHARS).toBeGreaterThanOrEqual(
      Buffer.alloc(EXPORT_PATCH_MAX_BYTES).toString('base64').length,
    );
    expect(MAX_BASE64_CHARS).toBeLessThan(
      Buffer.alloc(EXPORT_PATCH_MAX_BYTES + bytesPerQuantum).toString('base64').length,
    );
  });
});
