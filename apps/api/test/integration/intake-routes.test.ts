import { ApiErrorBodySchema } from '@agent-factory/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_APP_LIMITS } from '../../src/app-limits.ts';
import { buildApp } from '../../src/app.ts';
import { loadConfig } from '../../src/config/index.ts';
import type { IntakeIssue, IntakeResult } from '../../src/entities/intake.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countRows } from '../support/db-reads.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { emptyTables, migrateFresh } from '../support/integration-db.ts';

const INTAKE_URL = '/api/intake/issues';
const TITLE_MAX_LENGTH = 256;
const LABEL_MAX_LENGTH = 50;
const LABELS_MAX_COUNT = 100;
const BEYOND_INT4 = 3_000_000_000;

type Row = Record<string, unknown>;

describe('intake routes', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ config: loadConfig({ env: process.env }), logger: false });
    await migrateFresh({ db: app.db });
  });

  afterAll(() => app.close());

  beforeEach(() => emptyTables({ db: app.db }));

  const post = (payload: object) => app.inject({ method: 'POST', url: INTAKE_URL, payload });

  it('replies 201 for a new issue and 200 with the same ticket for a duplicate', async () => {
    const first = await post(sampleIntake());
    const second = await post(sampleIntake());

    expect(first.statusCode).toBe(201);
    expect(first.json<IntakeResult>()).toEqual({
      ticketId: expect.any(Number) as number,
      created: true,
    });
    expect(second.statusCode).toBe(200);
    expect(second.json<IntakeResult>()).toEqual({
      ticketId: first.json<IntakeResult>().ticketId,
      created: false,
    });
  });

  it('rejects issue number 0 with invalid_request', async () => {
    const response = await post(sampleIntake({ number: 0 }));

    expect(response.statusCode).toBe(400);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
  });

  it('rejects a payload without repository', async () => {
    const response = await post({ issue: sampleIntake().issue });

    expect(response.statusCode).toBe(400);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
  });

  const withIssue = (issue: Partial<IntakeIssue['issue']>): IntakeIssue => {
    const intake = sampleIntake();

    return { ...intake, issue: { ...intake.issue, ...issue } };
  };
  const withRepository = (repository: Partial<IntakeIssue['repository']>): IntakeIssue => {
    const intake = sampleIntake();

    return { ...intake, repository: { ...intake.repository, ...repository } };
  };

  it.each([
    ['a NUL in the title', withIssue({ title: 'bad\u0000title' })],
    ['a NUL in the body', withIssue({ body: 'bad\u0000body' })],
    ['a NUL in a label', withIssue({ labels: ['ok', 'bad\u0000label'] })],
    ['a title over the limit', withIssue({ title: 'x'.repeat(TITLE_MAX_LENGTH + 1) })],
    ['a label over the limit', withIssue({ labels: ['x'.repeat(LABEL_MAX_LENGTH + 1)] })],
    [
      'more labels than allowed',
      withIssue({ labels: Array.from({ length: LABELS_MAX_COUNT + 1 }, (_, i) => `l${i}`) }),
    ],
    ['an issue number beyond the integer column', withIssue({ number: BEYOND_INT4 })],
    ['an owner with a space', withRepository({ owner: 'bad owner' })],
    ['a repo name with a slash', withRepository({ name: 'bad/name' })],
  ])('rejects %s with invalid_request', async (_label, intake) => {
    const response = await post(intake);

    expect(response.statusCode).toBe(400);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
  });

  it('reserves the run for the agent named in the request', async () => {
    const response = await post({ ...sampleIntake(), agent: 'claude-code' });

    expect(response.statusCode).toBe(201);
    expect(
      await app.db<Row>(DbTables.Runs).where({ ticket_id: response.json<IntakeResult>().ticketId }),
    ).toEqual([expect.objectContaining({ agent: 'claude-code', status: 'queued' })]);
  });

  it.each([
    ['the built-in worker name', 'simulated'],
    ['the webhook headless agent name', 'claude-headless'],
    ['a name with a space and capitals', 'Claude Code'],
  ])('rejects %s as an agent and stores nothing', async (_label, agent) => {
    const response = await post({ ...sampleIntake(), agent });

    expect(response.statusCode).toBe(400);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
    expect(await countRows({ db: app.db, table: DbTables.Tickets })).toBe(0);
    expect(await countRows({ db: app.db, table: DbTables.Runs })).toBe(0);
  });

  it('refuses a text/plain body', async () => {
    const response = await app.inject({
      method: 'POST',
      url: INTAKE_URL,
      headers: { 'content-type': 'text/plain' },
      payload: JSON.stringify(sampleIntake()),
    });

    expect(response.statusCode).toBe(415);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
  });

  it('refuses a cross-site write', async () => {
    const response = await app.inject({
      method: 'POST',
      url: INTAKE_URL,
      headers: { origin: 'https://evil.example' },
      payload: sampleIntake(),
    });

    expect(response.statusCode).toBe(403);
  });

  it('refuses a body over the limit', async () => {
    const response = await app.inject({
      method: 'POST',
      url: INTAKE_URL,
      headers: { 'content-type': 'application/json' },
      payload: 'x'.repeat(DEFAULT_APP_LIMITS.bodyLimitBytes + 1),
    });

    expect(response.statusCode).toBe(413);
  });
});
