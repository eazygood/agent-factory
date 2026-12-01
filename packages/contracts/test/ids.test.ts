import { describe, expect, it } from 'vitest';

import { INT4_MAX, RepoIdSchema, RunIdSchema, TicketIdSchema } from '../src/index.ts';

describe.each([
  ['RepoIdSchema', RepoIdSchema],
  ['TicketIdSchema', TicketIdSchema],
  ['RunIdSchema', RunIdSchema],
])('%s', (_name, schema) => {
  it('accepts the largest Postgres integer', () => {
    expect(schema.safeParse(INT4_MAX).success).toBe(true);
  });

  it.each([0, -1, 1.5, INT4_MAX + 1])('rejects %s', (value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});
