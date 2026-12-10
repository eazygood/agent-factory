import { describe, expect, it } from 'vitest';

import { DEFAULT_APP_LIMITS } from '../../src/app-limits.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { countAllTables, countRows } from '../support/db-reads.ts';
import { WEBHOOK_ENV, WEBHOOK_URL, deliver, sign } from '../support/github-webhook-fixtures.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';

const BODY_LIMIT_BYTES = 1_048_576;
const INTAKE_URL = '/api/intake/issues';

// ASCII only, so the string length is the byte length.
const payloadOfBytes = ({ bytes }: { bytes: number }) => {
  const overhead = Buffer.byteLength(JSON.stringify({ zen: '' }));

  return { zen: 'a'.repeat(bytes - overhead) };
};

describe('github webhook route: bodies', () => {
  const { app } = useApiApp({ env: WEBHOOK_ENV });
  const db = () => app().db;

  it('refuses a body over 1 MiB and stores nothing', async () => {
    const response = await deliver({
      app: app(),
      event: 'ping',
      payload: payloadOfBytes({ bytes: BODY_LIMIT_BYTES + 1 }),
    });

    expect(response.statusCode).toBe(413);
    expect(await countAllTables({ db: db() })).toEqual(
      Object.fromEntries(Object.values(DbTables).map((table) => [table, 0])),
    );
  });

  it('accepts a body of exactly 1 MiB, past the global limit', async () => {
    expect(BODY_LIMIT_BYTES).toBeGreaterThan(DEFAULT_APP_LIMITS.bodyLimitBytes);

    const response = await deliver({
      app: app(),
      event: 'ping',
      payload: payloadOfBytes({ bytes: BODY_LIMIT_BYTES }),
    });

    expect(response.statusCode).toBe(200);
    expect(await countRows({ db: db(), table: DbTables.Deliveries })).toBe(1);
  });

  it('refuses a signed body that is not JSON without echoing it', async () => {
    const body = 'definitely-not-json-marker';
    const response = await app().inject({
      method: 'POST',
      url: WEBHOOK_URL,
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'ping',
        'x-github-delivery': 'not-json-1',
        'x-hub-signature-256': sign({ body }),
      },
      payload: body,
    });

    expect(response.statusCode).toBe(400);
    expect(response.body).not.toContain(body);
    expect(await countRows({ db: db(), table: DbTables.Deliveries })).toBe(0);
  });

  it('keeps the raw-body parser and the 1 MiB limit out of the other routes', async () => {
    const intake = await app().inject({
      method: 'POST',
      url: INTAKE_URL,
      payload: sampleIntake(),
    });
    const oversized = await app().inject({
      method: 'POST',
      url: INTAKE_URL,
      payload: { ...sampleIntake(), padding: 'a'.repeat(DEFAULT_APP_LIMITS.bodyLimitBytes) },
    });

    expect(intake.statusCode).toBe(201);
    expect(oversized.statusCode).toBe(413);
  });
});
