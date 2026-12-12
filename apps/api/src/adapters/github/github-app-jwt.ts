import { createSign } from 'node:crypto';

// GitHub allows 10 minutes; the backdate absorbs clock drift and the lifetime stays under the cap.
const JWT_BACKDATE_SECONDS = 60;
const JWT_LIFETIME_SECONDS = 540;
const JWT_HEADER = { alg: 'RS256', typ: 'JWT' };
const SIGNING_FAILED_MESSAGE = 'Could not sign the GitHub App JWT';

const encode = ({ value }: { value: object }): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

export const createAppJwt = ({
  appId,
  privateKeyPem,
  nowSeconds,
}: {
  appId: string | number;
  privateKeyPem: string;
  nowSeconds: number;
}): string => {
  const signingInput = [
    encode({ value: JWT_HEADER }),
    encode({
      value: {
        iat: nowSeconds - JWT_BACKDATE_SECONDS,
        exp: nowSeconds + JWT_LIFETIME_SECONDS,
        iss: appId,
      },
    }),
  ].join('.');

  try {
    const signature = createSign('RSA-SHA256').update(signingInput).sign(privateKeyPem);

    return `${signingInput}.${signature.toString('base64url')}`;
  } catch {
    // The crypto error can quote the key material it failed to parse.
    throw new Error(SIGNING_FAILED_MESSAGE);
  }
};
