import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { apiRequest, postJson } from '../src/api/client.ts';

const PATH = '/api/echo';
const EchoSchema = z.object({ ok: z.boolean() });

const stubFetch = () => {
  const fetchStub = vi.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );

  vi.stubGlobal('fetch', fetchStub);

  return fetchStub;
};

const sentInit = (fetchStub: ReturnType<typeof stubFetch>) =>
  (fetchStub.mock.calls[0] as unknown as [string, RequestInit])[1];

describe('the request method', () => {
  it('is GET for a read, with no body', async () => {
    const fetchStub = stubFetch();

    await apiRequest({ path: PATH, schema: EchoSchema });

    expect(sentInit(fetchStub).method ?? 'GET').toBe('GET');
    expect(sentInit(fetchStub).body).toBeUndefined();
  });

  it('is POST with a JSON body for postJson', async () => {
    const fetchStub = stubFetch();

    await postJson({ path: PATH, body: { reason: 'again' }, schema: EchoSchema });

    expect(sentInit(fetchStub)).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ reason: 'again' }),
      headers: { 'content-type': 'application/json' },
    });
  });

  it('stays POST when the body is undefined', async () => {
    const fetchStub = stubFetch();

    await postJson({ path: PATH, body: undefined, schema: EchoSchema });

    expect(sentInit(fetchStub).method).toBe('POST');
  });
});
