import { describe, expect, it } from 'vitest';

import { DbTables } from '../../src/repositories/db-tables.ts';
import { FULL_NAME, useConfigureRepoCli } from '../support/configure-repo-cli.ts';
import { emptyTables } from '../support/integration-db.ts';
import { CONFIG_REPO, readStoredConfig, seedConfigRepo } from '../support/repo-config-fixtures.ts';

const OWNER = CONFIG_REPO.owner;
const CHECKS = [
  { name: 'unit', command: 'pnpm test' },
  { name: 'lint', command: 'pnpm lint' },
];

describe('repo:configure', () => {
  const { app, run, exec, stored, writeChecksFile } = useConfigureRepoCli();

  it('sets the allowlist and the checks from a file, and prints them', async () => {
    const path = await writeChecksFile({ content: JSON.stringify(CHECKS) });
    const argv = ['--repo', FULL_NAME, '--allow', 'Alice', '--checks-file', path];

    const { exitCode, log, error } = await run({ argv });

    expect({ exitCode, error }).toEqual({ exitCode: 0, error: [] });
    expect(log).toEqual([
      `Allowed senders: alice, ${OWNER}`,
      'Check unit: pnpm test',
      'Check lint: pnpm lint',
    ]);
    expect(await stored()).toMatchObject({ allowed_senders: ['alice', OWNER], checks: CHECKS });
  });

  it('takes repeated --allow and --disallow, and matches the repo case-insensitively', async () => {
    const argv = ['--repo', FULL_NAME.toUpperCase(), '--allow', 'alice', '--allow', 'bob'];

    const { exitCode } = await run({ argv: [...argv, '--disallow', OWNER] });

    expect(exitCode).toBe(0);
    expect((await stored()).allowed_senders).toEqual(['alice', 'bob']);
  });

  it('says so when the allowlist ends up empty', async () => {
    const { log } = await run({ argv: ['--repo', FULL_NAME, '--disallow', OWNER] });

    expect(log).toEqual(['Allowed senders: (none)']);
  });

  it('configures the connected repo when an older, disconnected one has the same name', async () => {
    // Inserted first, so it is the one a plain "first match" would pick.
    await emptyTables({ db: app().db });
    await app()
      .db(DbTables.Repos)
      .insert({
        github_id: CONFIG_REPO.githubId + 1,
        owner: OWNER,
        name: CONFIG_REPO.name,
        status: 'disconnected',
      });
    const live = await seedConfigRepo({ db: app().db });

    const { exitCode } = await run({ argv: ['--repo', FULL_NAME, '--allow', 'alice'] });

    expect(exitCode).toBe(0);
    expect((await readStoredConfig({ db: app().db, repoId: live.id })).allowed_senders).toEqual([
      'alice',
      OWNER,
    ]);
  });

  it('configures the repo from the real entry point and exits 0', async () => {
    const { stdout, stderr } = await exec({ argv: ['--repo', FULL_NAME, '--allow', 'Alice'] });

    expect({ stdout, stderr }).toEqual({
      stdout: `Allowed senders: alice, ${OWNER}\n`,
      stderr: '',
    });
    expect((await stored()).allowed_senders).toEqual(['alice', OWNER]);
  });
});
