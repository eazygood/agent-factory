import { ApiErrorBodySchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { countAllTables, countRows } from '../support/db-reads.ts';
import { WEBHOOK_ENV, WEBHOOK_URL, deliver, sign } from '../support/github-webhook-fixtures.ts';

const PING = { zen: 'Keep it logically awesome.', hook_id: 1 };
const WRONG_SIGNATURE = `sha256=${'0'.repeat(64)}`;
const CONCURRENT_REDELIVERIES = 6;
const EMPTY_TABLES = Object.fromEntries(Object.values(DbTables).map((table) => [table, 0]));

type DeliveryRow = { delivery_id: string; event: string; action: string | null };

describe('github webhook route', () => {
  const { app } = useApiApp({ env: WEBHOOK_ENV });
  const db = () => app().db;
  const readDeliveries = () =>
    db()<DeliveryRow>(DbTables.Deliveries).select('delivery_id', 'event', 'action');

  it('refuses a wrong signature and stores nothing', async () => {
    const response = await deliver({
      app: app(),
      event: 'ping',
      payload: PING,
      signature: WRONG_SIGNATURE,
    });

    expect(response.statusCode).toBe(401);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('unauthorized');
    expect(await countAllTables({ db: db() })).toEqual(EMPTY_TABLES);
  });

  it('refuses a missing signature', async () => {
    const response = await deliver({ app: app(), event: 'ping', payload: PING, signature: null });

    expect(response.statusCode).toBe(401);
    expect(await countAllTables({ db: db() })).toEqual(EMPTY_TABLES);
  });

  it('refuses a signature header sent twice', async () => {
    const body = JSON.stringify(PING);
    const response = await deliver({
      app: app(),
      event: 'ping',
      payload: PING,
      signature: [sign({ body }), sign({ body })],
    });

    expect(response.statusCode).toBe(401);
    expect(await countAllTables({ db: db() })).toEqual(EMPTY_TABLES);
  });

  it('answers an unsigned request without a delivery id with 401, not 400', async () => {
    const response = await deliver({
      app: app(),
      event: 'ping',
      payload: PING,
      deliveryId: null,
      signature: null,
    });

    expect(response.statusCode).toBe(401);
  });

  it('verifies the signature over the raw bytes, not a re-serialised body', async () => {
    const body = '{ "zen" :   "Keep it logically awesome." }';
    const response = await app().inject({
      method: 'POST',
      url: WEBHOOK_URL,
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'ping',
        'x-github-delivery': 'raw-bytes-1',
        'x-hub-signature-256': sign({ body }),
      },
      payload: body,
    });

    expect(response.statusCode).toBe(200);
  });

  it('acknowledges a ping and stores the delivery', async () => {
    const response = await deliver({ app: app(), event: 'ping', payload: PING });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ignored' });
    expect(await readDeliveries()).toEqual([
      { delivery_id: expect.any(String) as string, event: 'ping', action: null },
    ]);
  });

  it('stores and ignores an unknown event', async () => {
    const response = await deliver({ app: app(), event: 'push', payload: { ref: 'refs/heads/x' } });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ignored' });
    expect(await readDeliveries()).toEqual([
      { delivery_id: expect.any(String) as string, event: 'push', action: null },
    ]);
  });

  it('answers a redelivery as a duplicate', async () => {
    const first = await deliver({ app: app(), event: 'ping', payload: PING, deliveryId: 'dup-1' });
    const second = await deliver({ app: app(), event: 'ping', payload: PING, deliveryId: 'dup-1' });

    expect(first.json()).toEqual({ status: 'ignored' });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual({ duplicate: true });
    expect(await countRows({ db: db(), table: DbTables.Deliveries })).toBe(1);
  });

  it('lets the unique constraint pick one winner among concurrent redeliveries', async () => {
    const responses = await Promise.all(
      Array.from({ length: CONCURRENT_REDELIVERIES }, () =>
        deliver({ app: app(), event: 'ping', payload: PING, deliveryId: 'race-1' }),
      ),
    );
    const bodies = responses.map((response) => response.json<Record<string, unknown>>());

    expect(responses.every((response) => response.statusCode === 200)).toBe(true);
    expect(bodies.filter((body) => body.status === 'ignored')).toHaveLength(1);
    expect(bodies.filter((body) => body.duplicate === true)).toHaveLength(
      CONCURRENT_REDELIVERIES - 1,
    );
    expect(await countRows({ db: db(), table: DbTables.Deliveries })).toBe(1);
  });

  it('refuses a signed malformed payload without storing the delivery', async () => {
    const response = await deliver({ app: app(), event: 'issues', payload: { action: 'labeled' } });

    expect(response.statusCode).toBe(400);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
    expect(await countRows({ db: db(), table: DbTables.Deliveries })).toBe(0);
  });

  it('refuses a signed request without a delivery id', async () => {
    const response = await deliver({ app: app(), event: 'ping', payload: PING, deliveryId: null });

    expect(response.statusCode).toBe(400);
    expect(await countRows({ db: db(), table: DbTables.Deliveries })).toBe(0);
  });

  it('refuses a signed request without an event header', async () => {
    const response = await deliver({ app: app(), event: null, payload: PING });

    expect(response.statusCode).toBe(400);
    expect(await countRows({ db: db(), table: DbTables.Deliveries })).toBe(0);
  });

  it('refuses a signed request with a malformed event name', async () => {
    const response = await deliver({ app: app(), event: 'Push!', payload: PING });

    expect(response.statusCode).toBe(400);
    expect(await countRows({ db: db(), table: DbTables.Deliveries })).toBe(0);
  });
});
