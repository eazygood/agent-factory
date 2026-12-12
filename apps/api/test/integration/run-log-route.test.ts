import { mkdir } from 'node:fs/promises';

import { ApiErrorBodySchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { useApiApp } from '../support/api-app.ts';
import {
  LOG_TEXT,
  SECRET_TEXT,
  seedHeadlessRun,
  useWorkspaceSandbox,
} from '../support/run-log-route-fixtures.ts';

const UNKNOWN_RUN_ID = 999;

describe('GET /api/runs/:runId/log', () => {
  const sandbox = useWorkspaceSandbox();
  const { app } = useApiApp({ env: sandbox.env });
  const db = () => app().db;
  const getLog = ({ runId, host }: { runId: number | string; host?: string }) =>
    app().inject({
      method: 'GET',
      url: `/api/runs/${runId}/log`,
      ...(host === undefined ? {} : { headers: { host } }),
    });
  const seedWithLog = async ({ path }: { path: string | null }) =>
    (await seedHeadlessRun({ db: db(), logPath: path })).runId;
  const expectNotFound = (response: Awaited<ReturnType<typeof getLog>>) => {
    expect(response.statusCode).toBe(404);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('not_found');
    expect(response.body).not.toContain(sandbox.workspacesDir);
    expect(response.body).not.toContain(SECRET_TEXT.trim());
  };

  it('streams the log as plain text that is never sniffed or cached', async () => {
    const path = await sandbox.writeLog({ path: sandbox.logIn({ base: sandbox.workspacesDir }) });
    const runId = await seedWithLog({ path });

    const response = await getLog({ runId });

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe(LOG_TEXT);
    expect(response.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('serves log text that looks like markup as text, byte for byte', async () => {
    const hostile = '<script>alert(1)</script>\n';
    const path = await sandbox.writeLog({
      path: sandbox.logIn({ base: sandbox.workspacesDir }),
      text: hostile,
    });
    const runId = await seedWithLog({ path });

    const response = await getLog({ runId });

    expect(response.body).toBe(hostile);
    expect(response.headers['content-type']).toBe('text/plain; charset=utf-8');
  });

  it('answers 404 when retention deleted the file, without naming its path', async () => {
    const path = sandbox.logIn({ base: sandbox.workspacesDir });
    const runId = await seedWithLog({ path });

    expectNotFound(await getLog({ runId }));
  });

  it('answers 404 for a run with no stored log path', async () => {
    const runId = await seedWithLog({ path: null });

    expectNotFound(await getLog({ runId }));
  });

  it('answers 404 for an unknown run', async () => {
    expectNotFound(await getLog({ runId: UNKNOWN_RUN_ID }));
  });

  it.each(['0', 'abc', '1.5', '-1', '3000000000'])('answers 400 for the run id %s', async (id) => {
    const response = await getLog({ runId: id });

    expect(response.statusCode).toBe(400);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
  });

  it('refuses a request whose Host is not a loopback name', async () => {
    const path = await sandbox.writeLog({ path: sandbox.logIn({ base: sandbox.workspacesDir }) });
    const runId = await seedWithLog({ path });

    const response = await getLog({ runId, host: 'evil.example' });

    expect(response.statusCode).toBe(403);
    expect(response.body).not.toContain(LOG_TEXT);
  });

  describe('a stored path that is not a plain file inside the workspaces directory', () => {
    const outsideFile = () =>
      sandbox.writeLog({ path: `${sandbox.outsideDir}/secret.log`, text: SECRET_TEXT });

    it('refuses a file outside the directory', async () => {
      const runId = await seedWithLog({ path: await outsideFile() });

      expectNotFound(await getLog({ runId }));
    });

    it('refuses a symlink inside the directory that points outside it', async () => {
      const target = await outsideFile();
      const path = await sandbox.link({
        path: sandbox.logIn({ base: sandbox.workspacesDir }),
        target,
      });
      const runId = await seedWithLog({ path });

      expectNotFound(await getLog({ runId }));
    });

    it('refuses a symlink even when it points at another file inside the directory', async () => {
      const target = await sandbox.writeLog({
        path: sandbox.logIn({ base: sandbox.workspacesDir, runId: 2 }),
      });
      const path = await sandbox.link({
        path: sandbox.logIn({ base: sandbox.workspacesDir }),
        target,
      });
      const runId = await seedWithLog({ path });

      expectNotFound(await getLog({ runId }));
    });

    it('refuses a path that climbs out of the directory with ..', async () => {
      await outsideFile();
      // The run directory has to exist, or the path fails to resolve for a boring reason.
      await mkdir(`${sandbox.workspacesDir}/run-1`);
      const path = `${sandbox.workspacesDir}/run-1/../../outside/secret.log`;
      const runId = await seedWithLog({ path });

      expectNotFound(await getLog({ runId }));
    });

    it('refuses a sibling directory whose name starts with the same characters', async () => {
      const path = await sandbox.writeLog({
        path: sandbox.logIn({ base: sandbox.evilSiblingDir }),
        text: SECRET_TEXT,
      });
      const runId = await seedWithLog({ path });

      expectNotFound(await getLog({ runId }));
    });

    it('refuses a directory', async () => {
      const path = sandbox.logIn({ base: sandbox.workspacesDir });

      await sandbox.writeLog({ path: `${path}/inner.log` });
      const runId = await seedWithLog({ path });

      expectNotFound(await getLog({ runId }));
    });

    it('refuses a named pipe instead of waiting for a writer to open it', async () => {
      const path = await sandbox.fifo({ path: sandbox.logIn({ base: sandbox.workspacesDir }) });
      const runId = await seedWithLog({ path });

      expectNotFound(await getLog({ runId }));
    });

    it.each(['run.log', '', './run.log'])('refuses the relative path %j', async (path) => {
      const runId = await seedWithLog({ path });

      expectNotFound(await getLog({ runId }));
    });
  });
});

describe('GET /api/runs/:runId/log on an API without the headless agent', () => {
  const sandbox = useWorkspaceSandbox();
  const { app } = useApiApp({ env: { ...process.env, AGENT: 'simulated' } });

  it('serves nothing, even for a stored path to a real file', async () => {
    const path = await sandbox.writeLog({ path: sandbox.logIn({ base: sandbox.workspacesDir }) });
    const { runId } = await seedHeadlessRun({ db: app().db, logPath: path });

    const response = await app().inject({ method: 'GET', url: `/api/runs/${runId}/log` });

    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain(LOG_TEXT);
  });
});
