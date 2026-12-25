import { describe, expect, it } from 'vitest';

import { DbTables } from '../../src/repositories/db-tables.ts';
import * as repoManager from '../../src/managers/repo-manager.ts';
import {
  DEFAULT_BUDGET_LINES,
  FULL_NAME,
  useConfigureRepoCli,
} from '../support/configure-repo-cli.ts';
import { CONFIG_REPO } from '../support/repo-config-fixtures.ts';

const ALLOWED_HOSTS_MIGRATION = '20261222000001_allowed_hosts.ts';
const OWNER_LINE = `Allowed senders: ${CONFIG_REPO.owner}`;

describe('repo:configure allowed hosts', () => {
  const { app, run } = useConfigureRepoCli();

  const repo = async () =>
    (await repoManager.findOneByGithubId({ db: app().db, githubId: CONFIG_REPO.githubId }))!;

  it('adds hosts once each, sorted, and prints them', async () => {
    const flags = ['b.com', 'a.com', 'a.com'].flatMap((host) => ['--allow-host', host]);

    const { exitCode, log } = await run({ argv: ['--repo', FULL_NAME, ...flags] });

    expect(exitCode).toBe(0);
    expect(log).toEqual([OWNER_LINE, 'Allowed hosts: a.com, b.com', ...DEFAULT_BUDGET_LINES]);
    expect((await repo()).allowedHosts).toEqual(['a.com', 'b.com']);
  });

  it('removes a host and changes nothing else', async () => {
    await run({ argv: ['--repo', FULL_NAME, '--allow-host', 'a.com', '--allow-host', 'b.com'] });
    const before = await repo();

    await run({ argv: ['--repo', FULL_NAME, '--disallow-host', 'a.com'] });

    const after = await repo();

    expect(after).toEqual({ ...before, allowedHosts: ['b.com'], updatedAt: after.updatedAt });
  });

  it('reads no hosts for a repo that existed before the migration', async () => {
    const db = app().db;

    try {
      await db.migrate.down({ name: ALLOWED_HOSTS_MIGRATION });
      expect(await db.schema.hasColumn(DbTables.Repos, 'allowed_hosts')).toBe(false);
    } finally {
      await db.migrate.latest();
    }

    expect((await repo()).allowedHosts).toEqual([]);
  });
});
