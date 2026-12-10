import { createHmac, timingSafeEqual } from 'node:crypto';

const SIGNATURE_PREFIX = 'sha256=';

export const verifyGithubSignature = ({
  secret,
  rawBody,
  signatureHeader,
}: {
  secret: string;
  rawBody: Buffer;
  signatureHeader: string | undefined;
}): boolean => {
  if (!signatureHeader?.startsWith(SIGNATURE_PREFIX)) {
    return false;
  }

  const expected = Buffer.from(
    `${SIGNATURE_PREFIX}${createHmac('sha256', secret).update(rawBody).digest('hex')}`,
  );
  const received = Buffer.from(signatureHeader);

  // timingSafeEqual throws on unequal lengths, so a short header is rejected first.
  if (received.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(received, expected);
};
