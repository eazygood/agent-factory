import { describe, expect, it } from 'vitest';

import { ApiErrorBodySchema } from '../src/index.ts';

describe('ApiErrorBodySchema', () => {
  it('parses the error envelope and rejects an unknown code', () => {
    expect(ApiErrorBodySchema.parse({ error: { code: 'not_found', message: 'x' } })).toBeTruthy();
    expect(ApiErrorBodySchema.safeParse({ error: { code: 'teapot', message: 'x' } }).success).toBe(
      false,
    );
  });
});
