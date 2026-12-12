import { createVerify, generateKeyPairSync } from 'node:crypto';

const RSA_MODULUS_LENGTH = 2048;
const JWT_PART_COUNT = 3;

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: RSA_MODULUS_LENGTH });

// GitHub hands out PKCS#1 keys ("BEGIN RSA PRIVATE KEY"), so that is what the tests sign with.
export const TEST_PRIVATE_KEY_PEM = privateKey.export({ type: 'pkcs1', format: 'pem' });

export type DecodedJwt = {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signatureValid: boolean;
};

const decodePart = ({ part }: { part: string }): Record<string, unknown> =>
  JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;

export const decodeJwt = ({ jwt }: { jwt: string }): DecodedJwt => {
  const parts = jwt.split('.');

  if (parts.length !== JWT_PART_COUNT) {
    throw new Error(`Expected ${JWT_PART_COUNT} JWT parts, got ${parts.length}`);
  }

  const [header = '', payload = '', signature = ''] = parts;
  const signatureValid = createVerify('RSA-SHA256')
    .update(`${header}.${payload}`)
    .verify(publicKey, Buffer.from(signature, 'base64url'));

  return {
    header: decodePart({ part: header }),
    payload: decodePart({ part: payload }),
    signatureValid,
  };
};
