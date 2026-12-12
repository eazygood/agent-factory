import { describe, expect, it } from 'vitest';

import { verifyApiToken } from '../../src/routes/api-token.ts';
import { TEST_API_TOKEN, WRONG_API_TOKEN, bearer } from '../support/api-token.ts';

describe('verifyApiToken', () => {
  it('accepts the Bearer form of the configured token', () => {
    expect(
      verifyApiToken({ header: bearer({ token: TEST_API_TOKEN }), token: TEST_API_TOKEN }),
    ).toBe(true);
  });

  it.each([
    ['a missing header', undefined],
    ['an empty header', ''],
    ['the token without a scheme', TEST_API_TOKEN],
    ['another scheme', `Basic ${TEST_API_TOKEN}`],
    ['a lowercase scheme', `bearer ${TEST_API_TOKEN}`],
    ['a wrong token of the same length', bearer({ token: WRONG_API_TOKEN })],
    ['a shorter token', bearer({ token: TEST_API_TOKEN.slice(1) })],
    ['a longer token', bearer({ token: `${TEST_API_TOKEN}0` })],
  ])('rejects %s', (_name, header) => {
    expect(verifyApiToken({ header, token: TEST_API_TOKEN })).toBe(false);
  });

  it('rejects everything when no token is configured, even a bare scheme', () => {
    expect(verifyApiToken({ header: bearer({ token: TEST_API_TOKEN }), token: null })).toBe(false);
    expect(verifyApiToken({ header: 'Bearer ', token: null })).toBe(false);
    expect(verifyApiToken({ header: undefined, token: null })).toBe(false);
  });
});
