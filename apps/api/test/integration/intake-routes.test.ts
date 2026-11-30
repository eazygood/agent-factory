import { ApiErrorBodySchema } from '@agent-factory/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_APP_LIMITS } from '../../src/app-limits.ts';
import { buildApp } from '../../src/app.ts';
import { loadConfig } from '../../src/config/index.ts';
import type { IntakeIssue, IntakeResult } from '../../src/entities/intake.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { emptyTables, migrateFresh } from '../support/integration-db.ts';

const INTAKE_URL = '/api/intake/issues';
const TITLE_MAX_LENGTH = 256;
const LABEL_MAX_LENGTH = 50;
const LABELS_MAX_COUNT = 100;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_UNSUPPORTED_MEDIA_TYPE = 415;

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

    expect(first.statusCode).toBe(HTTP_CREATED);
    expect(first.json<IntakeResult>()).toEqual({
      ticketId: expect.any(Number) as number,
      created: true,
    });
    expect(second.statusCode).toBe(HTTP_OK);
    expect(second.json<IntakeResult>()).toEqual({
      ticketId: first.json<IntakeResult>().ticketId,
      created: false,
    });
  });

  it('rejects issue number 0 with invalid_request', async () => {
    const response = await post(sampleIntake({ number: 0 }));

    expect(response.statusCode).toBe(HTTP_BAD_REQUEST);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
  });

  it('rejects a payload without repository', async () => {
    const response = await post({ issue: sampleIntake().issue });

    expect(response.statusCode).toBe(HTTP_BAD_REQUEST);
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
    ['an owner with a space', withRepository({ owner: 'bad owner' })],
    ['a repo name with a slash', withRepository({ name: 'bad/name' })],
  ])('rejects %s with invalid_request', async (_label, intake) => {
    const response = await post(intake);

    expect(response.statusCode).toBe(HTTP_BAD_REQUEST);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
  });

  it('refuses a text/plain body', async () => {
    const response = await app.inject({
      method: 'POST',
      url: INTAKE_URL,
      headers: { 'content-type': 'text/plain' },
      payload: JSON.stringify(sampleIntake()),
    });

    expect(response.statusCode).toBe(HTTP_UNSUPPORTED_MEDIA_TYPE);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
  });

  it('refuses a cross-site write', async () => {
    const response = await app.inject({
      method: 'POST',
      url: INTAKE_URL,
      headers: { origin: 'https://evil.example' },
      payload: sampleIntake(),
    });

    expect(response.statusCode).toBe(HTTP_FORBIDDEN);
  });

  it('refuses a body over the limit', async () => {
    const response = await app.inject({
      method: 'POST',
      url: INTAKE_URL,
      headers: { 'content-type': 'application/json' },
      payload: 'x'.repeat(DEFAULT_APP_LIMITS.bodyLimitBytes + 1),
    });

    expect(response.statusCode).toBe(HTTP_PAYLOAD_TOO_LARGE);
  });
});
