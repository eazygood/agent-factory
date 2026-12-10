import { z } from 'zod';

// Postgres text cannot hold U+0000, so it must fail here as a 400 rather than as a 500 later.
export const NUL_CHARACTER = '\u0000';

export const withoutNul = z.string().refine((value) => !value.includes(NUL_CHARACTER), {
  message: 'Must not contain a NUL character',
});
