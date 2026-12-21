import { describe, expect, it, vi } from 'vitest';

import * as webhookManager from '../../src/managers/github/webhook-manager.ts';
import * as repoManager from '../../src/managers/repo-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { countRows } from '../support/db-reads.ts';
import { TEST_OWNER, WEBHOOK_ENV, deliver } from '../support/github-webhook-fixtures.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';

const INTAKE_URL = '/api/intake/issues';
const INSTALLATION_ID = 7001;
const OTHER_INSTALLATION_ID = 7002;
const STRANGER = 'stranger';
const ALPHA = { id: 501, full_name: `${TEST_OWNER}/alpha` };
const BETA = { id: 502, full_name: `${TEST_OWNER}/beta` };
const GAMMA = { id: 503, full_name: `${TEST_OWNER}/gamma` };

type Who = { id?: number; login?: string };
type Repositories = Who & { repositories: { id: number; full_name: string }[] };

const installation = ({ id = INSTALLATION_ID, login = TEST_OWNER }: Who = {}) => ({
  installation: { id, account: { login } },
});
const created = ({ repositories, ...who }: Repositories) => ({
  action: 'created',
  ...installation(who),
  repositories,
});
const added = ({ repositories, ...who }: Repositories) => ({
  action: 'added',
  ...installation(who),
  repositories_added: repositories,
});
const removed = ({ repositories, ...who }: Repositories) => ({
  action: 'removed',
  ...installation(who),
  repositories_removed: repositories,
});
const CONNECTED_ALPHA = {
  githubId: ALPHA.id,
  owner: TEST_OWNER,
  name: 'alpha',
  status: 'connected',
  installationId: INSTALLATION_ID,
  allowedSenders: [TEST_OWNER],
};
const deleted = (who: Who = {}) => ({ action: 'deleted', ...installation(who) });

describe('github installation', () => {
  const { app } = useApiApp({ env: WEBHOOK_ENV });
  const db = () => app().db;
  const install = ({ payload }: { payload: object }) =>
    deliver({ app: app(), event: 'installation', payload });
  const reposChanged = ({ payload }: { payload: object }) =>
    deliver({ app: app(), event: 'installation_repositories', payload });
  const readRepos = () => repoManager.findMany({ db: db() });
  const statusesByName = async () =>
    Object.fromEntries((await readRepos()).map((repo) => [repo.name, repo.status]));

  it('connects every repo of an installation by the owner', async () => {
    const response = await install({ payload: created({ repositories: [ALPHA, BETA] }) });

    expect(response.statusCode).toBe(202);
    expect(await readRepos()).toMatchObject([
      CONNECTED_ALPHA,
      { ...CONNECTED_ALPHA, githubId: BETA.id, name: 'beta' },
    ]);
  });

  it('finds a connected repo by its github id', async () => {
    await install({ payload: created({ repositories: [ALPHA] }) });

    const found = await repoManager.findOneByGithubId({ db: db(), githubId: ALPHA.id });
    const missing = await repoManager.findOneByGithubId({ db: db(), githubId: BETA.id });

    expect(found).toMatchObject({ githubId: ALPHA.id, name: 'alpha' });
    expect(missing).toBeNull();
  });

  it('ignores an installation by another account and stores no repo', async () => {
    const payload = created({ login: STRANGER, repositories: [ALPHA, BETA] });
    const response = await install({ payload });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ignored' });
    expect(await countRows({ db: db(), table: DbTables.Repos })).toBe(0);
  });

  it('ignores repos added by another account and stores nothing', async () => {
    const payload = added({ login: STRANGER, repositories: [ALPHA] });
    const response = await reposChanged({ payload });

    expect(response.statusCode).toBe(200);
    expect(await countRows({ db: db(), table: DbTables.Repos })).toBe(0);
  });

  it('logs which delivery was ignored and why, never the payload', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const delivery = { deliveryId: 'ignored-1', event: 'installation', action: 'created' };
    const webhook = {
      kind: 'installation_added' as const,
      installationId: INSTALLATION_ID,
      accountLogin: STRANGER,
      repositories: [{ githubId: ALPHA.id, owner: TEST_OWNER, name: 'alpha' }],
    };

    const outcome = await webhookManager.receiveDelivery({
      db: db(),
      log,
      owner: TEST_OWNER,
      appBotLogin: null,
      delivery,
      webhook,
    });

    expect(outcome).toBe('ignored');
    expect(log.info).toHaveBeenCalledExactlyOnceWith(
      { ...delivery, accountLogin: STRANGER, reason: 'not_owner' },
      expect.any(String),
    );
  });

  it('adds the owner once to a repo that intake created first', async () => {
    const intake = sampleIntake({ githubId: ALPHA.id, owner: TEST_OWNER, name: 'alpha' });

    await app().inject({ method: 'POST', url: INTAKE_URL, payload: intake });

    await install({ payload: created({ repositories: [ALPHA] }) });
    await reposChanged({ payload: added({ repositories: [ALPHA] }) });

    expect(await readRepos()).toMatchObject([CONNECTED_ALPHA]);
  });

  it('follows a repo rename, since the github id is the identity', async () => {
    const intake = sampleIntake({ githubId: ALPHA.id, owner: 'old-owner', name: 'old-name' });

    await app().inject({ method: 'POST', url: INTAKE_URL, payload: intake });

    await install({ payload: created({ repositories: [ALPHA] }) });

    expect(await readRepos()).toMatchObject([CONNECTED_ALPHA]);
  });

  it('keeps the senders a repo already allowed and appends the owner', async () => {
    await install({ payload: created({ repositories: [ALPHA] }) });
    await db()(DbTables.Repos)
      .where({ github_id: ALPHA.id })
      .update({ allowed_senders: ['alice'] });

    await reposChanged({ payload: added({ repositories: [ALPHA] }) });

    expect(await readRepos()).toMatchObject([{ allowedSenders: ['alice', TEST_OWNER] }]);
  });

  it('disconnects only the repos removed from an installation', async () => {
    await install({ payload: created({ repositories: [ALPHA, BETA] }) });

    const response = await reposChanged({ payload: removed({ repositories: [BETA] }) });

    expect(response.statusCode).toBe(202);
    expect(await statusesByName()).toEqual({ alpha: 'connected', beta: 'disconnected' });
  });

  it('does not disconnect a repo that belongs to another installation', async () => {
    await install({ payload: created({ repositories: [ALPHA] }) });

    await reposChanged({ payload: removed({ id: OTHER_INSTALLATION_ID, repositories: [ALPHA] }) });

    expect(await statusesByName()).toEqual({ alpha: 'connected' });
  });

  it('disconnects every repo of a deleted installation and no other', async () => {
    await install({ payload: created({ repositories: [ALPHA, BETA] }) });
    await install({ payload: created({ id: OTHER_INSTALLATION_ID, repositories: [GAMMA] }) });

    const response = await install({ payload: deleted() });

    expect(response.statusCode).toBe(202);
    expect(await statusesByName()).toEqual({
      alpha: 'disconnected',
      beta: 'disconnected',
      gamma: 'connected',
    });
  });

  it('connects a disconnected repo again when it is reinstalled', async () => {
    await install({ payload: created({ repositories: [ALPHA] }) });
    await install({ payload: deleted() });

    await install({ payload: created({ id: OTHER_INSTALLATION_ID, repositories: [ALPHA] }) });

    expect(await readRepos()).toMatchObject([
      { ...CONNECTED_ALPHA, installationId: OTHER_INSTALLATION_ID },
    ]);
  });
});
