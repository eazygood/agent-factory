import type { AddressInfo } from 'node:net';

import { ApiErrorBodySchema } from '@agent-factory/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../src/app.ts';
import { buildSampleIssue, submitSampleIssue } from '../../src/cli/sample-issue.ts';
import { loadConfig } from '../../src/config/index.ts';
import { emptyTables, migrateFresh } from '../support/integration-db.ts';

const UNUSED_PORT = 1;

const demoIntake = () => buildSampleIssue({ issueNumber: null, fail: false, repo: null });

describe('submitSampleIssue', () => {
  let app: FastifyInstance;
  let apiUrl: string;

  beforeAll(async () => {
    app = await buildApp({ config: loadConfig({ env: process.env }), logger: false });
    await migrateFresh({ db: app.db });
    await app.listen({ host: '127.0.0.1', port: 0 });
    apiUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/api`;
  });

  afterAll(() => app.close());

  beforeEach(() => emptyTables({ db: app.db }));

  it('creates the ticket over HTTP, then reports the duplicate', async () => {
    const intake = demoIntake();
    const first = await submitSampleIssue({ apiUrl, intake });
    const second = await submitSampleIssue({ apiUrl, intake });

    expect([first.status, second.status]).toEqual([201, 200]);
    expect(second.result).toEqual({ ticketId: first.result.ticketId, created: false });
  });

  it('rejects with the API error message when the API refuses the issue', async () => {
    const valid = demoIntake();
    const intake = { ...valid, issue: { ...valid.issue, title: '' } };
    const refusal = await app.inject({
      method: 'POST',
      url: '/api/intake/issues',
      payload: intake,
    });
    const { message } = ApiErrorBodySchema.parse(refusal.json()).error;

    const rejection = expect(submitSampleIssue({ apiUrl, intake })).rejects;

    await rejection.toThrow(message);
    await rejection.not.toThrow('Is the API running');
  });

  it('says the API is not reachable when nothing listens', async () => {
    const unreachable = `http://127.0.0.1:${UNUSED_PORT}/api`;

    await expect(submitSampleIssue({ apiUrl: unreachable, intake: demoIntake() })).rejects.toThrow(
      `API not reachable at ${unreachable}`,
    );
  });
});
