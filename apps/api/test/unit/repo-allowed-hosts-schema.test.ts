import { describe, expect, it } from 'vitest';

import { RepoConfigPatchSchema } from '../../src/routes/schemas/repo-config-schemas.ts';

const hosts = (count: number) => Array.from({ length: count }, (_, index) => `host${index}.com`);

describe('repo config: allowed hosts', () => {
  it.each(['https://a.com', 'a.com:443', '*.a.com', 'A.com', '10.0.0.1', '::1'])(
    'refuses %s in either list',
    (host) => {
      expect(RepoConfigPatchSchema.safeParse({ allowHosts: [host] }).success).toBe(false);
      expect(RepoConfigPatchSchema.safeParse({ disallowHosts: [host] }).success).toBe(false);
    },
  );

  it('takes twenty hosts and refuses a twenty-first', () => {
    expect(RepoConfigPatchSchema.safeParse({ allowHosts: hosts(20) }).success).toBe(true);
    expect(RepoConfigPatchSchema.safeParse({ allowHosts: hosts(21) }).success).toBe(false);
  });

  it('accepts a patch that only removes a host', () => {
    expect(RepoConfigPatchSchema.safeParse({ disallowHosts: ['a.com'] }).success).toBe(true);
  });

  it('refuses a host in both lists', () => {
    const patch = { allowHosts: ['a.com'], disallowHosts: ['a.com'] };

    expect(RepoConfigPatchSchema.safeParse(patch).success).toBe(false);
  });
});
