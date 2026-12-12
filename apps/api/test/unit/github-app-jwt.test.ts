import { describe, expect, it } from 'vitest';

import { createAppJwt } from '../../src/adapters/github/github-app-jwt.ts';
import { TEST_PRIVATE_KEY_PEM, decodeJwt } from '../support/github-app-keys.ts';

const NOW_SECONDS = 1_700_000_000;
const BACKDATE_SECONDS = 60;
const LIFETIME_SECONDS = 540;
const BASE64URL_ONLY = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const KEY_MARKER = 'PRIVATE-KEY-BODY-MARKER';

describe('createAppJwt', () => {
  it('signs RS256 with the private key, verifiable with the matching public key', () => {
    const jwt = createAppJwt({
      appId: '12345',
      privateKeyPem: TEST_PRIVATE_KEY_PEM,
      nowSeconds: NOW_SECONDS,
    });

    expect(jwt).toMatch(BASE64URL_ONLY);
    expect(decodeJwt({ jwt }).signatureValid).toBe(true);
  });

  it('carries the RS256 header and backdates iat 60s and expires exp 540s after now', () => {
    const { header, payload } = decodeJwt({
      jwt: createAppJwt({
        appId: '12345',
        privateKeyPem: TEST_PRIVATE_KEY_PEM,
        nowSeconds: NOW_SECONDS,
      }),
    });

    expect(header).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(payload).toEqual({
      iat: NOW_SECONDS - BACKDATE_SECONDS,
      exp: NOW_SECONDS + LIFETIME_SECONDS,
      iss: '12345',
    });
  });

  it('keeps a numeric app id numeric', () => {
    const { payload } = decodeJwt({
      jwt: createAppJwt({
        appId: 12345,
        privateKeyPem: TEST_PRIVATE_KEY_PEM,
        nowSeconds: NOW_SECONDS,
      }),
    });

    expect(payload.iss).toBe(12345);
  });

  it('does not repeat a bad private key in the error it throws', () => {
    const badKey = `-----BEGIN RSA PRIVATE KEY-----\n${KEY_MARKER}\n-----END RSA PRIVATE KEY-----\n`;
    let thrown: unknown;

    try {
      createAppJwt({ appId: '12345', privateKeyPem: badKey, nowSeconds: NOW_SECONDS });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).not.toContain(KEY_MARKER);
    expect((thrown as Error).message).not.toContain('PRIVATE KEY');
    expect((thrown as Error).cause).toBeUndefined();
  });
});
