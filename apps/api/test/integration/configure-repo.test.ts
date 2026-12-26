import { describe, expect, it } from 'vitest';

import { DbTables } from '../../src/repositories/db-tables.ts';
import {
  DEFAULT_BUDGET_LINES,
  FULL_NAME,
  useConfigureRepoCli,
} from '../support/configure-repo-cli.ts';
import { emptyTables } from '../support/integration-db.ts';
import { CONFIG_REPO, readStoredConfig, seedConfigRepo } from '../support/repo-config-fixtures.ts';

const OWNER = CONFIG_REPO.owner;
const CHECKS = [
  { name: 'unit', command: 'pnpm test' },
  { name: 'lint', command: 'pnpm lint' },
];

describe('repo:configure', () => {
  const { app, run, exec, stored, storedBudgets, writeChecksFile } = useConfigureRepoCli();

  it('sets the allowlist and the checks from a file, and prints them', async () => {
    const path = await writeChecksFile({ content: JSON.stringify(CHECKS) });
    const argv = ['--repo', FULL_NAME, '--allow', 'Alice', '--checks-file', path];

    const { exitCode, log, error } = await run({ argv });

    expect({ exitCode, error }).toEqual({ exitCode: 0, error: [] });
    expect(log).toEqual([
      `Allowed senders: alice, ${OWNER}`,
      'Allowed hosts: (none)',
      'Check unit: pnpm test',
      'Check lint: pnpm lint',
      ...DEFAULT_BUDGET_LINES,
    ]);
    expect(await stored()).toMatchObject({ allowed_senders: ['alice', OWNER], checks: CHECKS });
  });

  it('prints the current settings and changes nothing when only --repo is given', async () => {
    const before = await stored();

    const { exitCode, log, error } = await run({ argv: ['--repo', FULL_NAME] });

    expect({ exitCode, error }).toEqual({ exitCode: 0, error: [] });
    expect(log).toEqual([
      `Allowed senders: ${OWNER}`,
      'Allowed hosts: (none)',
      ...DEFAULT_BUDGET_LINES,
    ]);
    expect(await stored()).toEqual(before);
  });

  it('takes repeated --allow and --disallow, and matches the repo case-insensitively', async () => {
    const argv = ['--repo', FULL_NAME.toUpperCase(), '--allow', 'alice', '--allow', 'bob'];

    const { exitCode } = await run({ argv: [...argv, '--disallow', OWNER] });

    expect(exitCode).toBe(0);
    expect((await stored()).allowed_senders).toEqual(['alice', 'bob']);
  });

  it('says so when the allowlist ends up empty', async () => {
    const { log } = await run({ argv: ['--repo', FULL_NAME, '--disallow', OWNER] });

    expect(log).toEqual([
      'Allowed senders: (none)',
      'Allowed hosts: (none)',
      ...DEFAULT_BUDGET_LINES,
    ]);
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
      stdout: [
        `Allowed senders: alice, ${OWNER}`,
        'Allowed hosts: (none)',
        ...DEFAULT_BUDGET_LINES,
        '',
      ].join('\n'),
      stderr: '',
    });
    expect((await stored()).allowed_senders).toEqual(['alice', OWNER]);
  });

  it('sets a monthly budget and prints it without a default suffix', async () => {
    const { exitCode, log } = await run({
      argv: ['--repo', FULL_NAME, '--monthly-budget', '40'],
    });

    expect(exitCode).toBe(0);
    expect(log).toEqual([
      `Allowed senders: ${OWNER}`,
      'Allowed hosts: (none)',
      'Run cap: $2.00 (default)',
      'Monthly budget: $40.00',
    ]);
    expect(await storedBudgets()).toEqual({ runCap: null, monthlyBudget: 40 });
  });

  it('sets a run cap in cents, then resets it with default', async () => {
    const set = await run({ argv: ['--repo', FULL_NAME, '--run-cap', '2.05'] });

    expect(set.log).toContain('Run cap: $2.05');
    expect(await storedBudgets()).toEqual({ runCap: 2.05, monthlyBudget: null });

    const reset = await run({ argv: ['--repo', FULL_NAME, '--run-cap', 'default'] });

    expect({ exitCode: reset.exitCode, log: reset.log }).toEqual({
      exitCode: 0,
      log: [`Allowed senders: ${OWNER}`, 'Allowed hosts: (none)', ...DEFAULT_BUDGET_LINES],
    });
    expect(await storedBudgets()).toEqual({ runCap: null, monthlyBudget: null });
  });

  it('changes one budget and keeps the other, and takes both in one call', async () => {
    await run({ argv: ['--repo', FULL_NAME, '--run-cap', '5', '--monthly-budget', '60'] });

    const { log } = await run({ argv: ['--repo', FULL_NAME, '--monthly-budget', 'default'] });

    expect(log.slice(-2)).toEqual(['Run cap: $5.00', 'Monthly budget: $25.00 (default)']);
    expect(await storedBudgets()).toEqual({ runCap: 5, monthlyBudget: null });
  });

  it('does not touch the allowlist when only a budget is passed', async () => {
    await run({ argv: ['--repo', FULL_NAME, '--allow', 'alice', '--run-cap', '3'] });

    await run({ argv: ['--repo', FULL_NAME, '--monthly-budget', '30'] });

    expect((await stored()).allowed_senders).toEqual(['alice', OWNER]);
  });
});
