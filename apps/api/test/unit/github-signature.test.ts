import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { verifyGithubSignature } from '../../src/routes/github-signature.ts';

const SECRET = 'test-secret-0123456789';
const BODY = '{"a":1}';

const sign = ({ secret, body }: { secret: string; body: string }) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

describe('verifyGithubSignature', () => {
  it('accepts the signature of the raw body', () => {
    expect(
      verifyGithubSignature({
        secret: SECRET,
        rawBody: Buffer.from(BODY),
        signatureHeader: sign({ secret: SECRET, body: BODY }),
      }),
    ).toBe(true);
  });

  it('rejects a signature made for a different body', () => {
    expect(
      verifyGithubSignature({
        secret: SECRET,
        rawBody: Buffer.from('{"a":2}'),
        signatureHeader: sign({ secret: SECRET, body: BODY }),
      }),
    ).toBe(false);
  });

  it('rejects a signature made with a different secret', () => {
    expect(
      verifyGithubSignature({
        secret: SECRET,
        rawBody: Buffer.from(BODY),
        signatureHeader: sign({ secret: 'another-secret-0123456789', body: BODY }),
      }),
    ).toBe(false);
  });

  it('rejects a missing header', () => {
    expect(
      verifyGithubSignature({
        secret: SECRET,
        rawBody: Buffer.from(BODY),
        signatureHeader: undefined,
      }),
    ).toBe(false);
  });

  it('rejects a header without the sha256= prefix', () => {
    const [, hex] = sign({ secret: SECRET, body: BODY }).split('=');

    expect(
      verifyGithubSignature({ secret: SECRET, rawBody: Buffer.from(BODY), signatureHeader: hex }),
    ).toBe(false);
  });

  it('rejects a header of the wrong length without throwing', () => {
    expect(
      verifyGithubSignature({
        secret: SECRET,
        rawBody: Buffer.from(BODY),
        signatureHeader: 'sha256=abc',
      }),
    ).toBe(false);
  });
});
