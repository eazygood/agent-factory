import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';

import type { ProxyCredential } from './proxy-types.ts';

const BEARER = /^Bearer\s+(.+)$/i;
const TOKEN_SEPARATOR = ',';

const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'expect',
];

// The proxy sets these itself: the credential, the body length it buffered, and an encoding it
// can meter.
const REPLACED = ['host', 'content-length', 'x-api-key', 'authorization', 'accept-encoding'];

// The provider learns nothing about the container's network or cookies, and the container nothing
// about the account behind the key.
const IDENTIFYING_REQUEST = ['cookie', 'forwarded', 'via', 'x-real-ip'];
const FORWARDED_PREFIX = 'x-forwarded-';
const ACCOUNT_RESPONSE = ['set-cookie', 'anthropic-organization-id'];

const namedByConnection = ({ headers }: { headers: IncomingHttpHeaders }): string[] =>
  (headers.connection ?? '')
    .split(TOKEN_SEPARATOR)
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token !== '');

const copyExcept = ({
  headers,
  dropped,
  droppedPrefix,
}: {
  headers: IncomingHttpHeaders;
  dropped: string[];
  droppedPrefix?: string;
}): OutgoingHttpHeaders => {
  const kept: OutgoingHttpHeaders = {};
  const names = new Set([...dropped, ...HOP_BY_HOP, ...namedByConnection({ headers })]);

  for (const [name, value] of Object.entries(headers)) {
    const prefixed = droppedPrefix !== undefined && name.startsWith(droppedPrefix);

    if (value !== undefined && !names.has(name) && !prefixed) {
      kept[name] = value;
    }
  }

  return kept;
};

// Only the header the mode's SDK sends is read: a stand-in in the other one is not a credential.
export const standInFrom = ({
  headers,
  kind,
}: {
  headers: IncomingHttpHeaders;
  kind: ProxyCredential['kind'];
}): string | null => {
  if (kind === 'api_key') {
    const value = headers['x-api-key'];

    return typeof value === 'string' && value !== '' ? value : null;
  }

  return BEARER.exec(headers.authorization ?? '')?.[1] ?? null;
};

export const upstreamHeaders = ({
  headers,
  credential,
  bodyLength,
}: {
  headers: IncomingHttpHeaders;
  credential: ProxyCredential;
  bodyLength: number;
}): OutgoingHttpHeaders => ({
  ...copyExcept({
    headers,
    dropped: [...REPLACED, ...IDENTIFYING_REQUEST],
    droppedPrefix: FORWARDED_PREFIX,
  }),
  'accept-encoding': 'identity',
  'content-length': String(bodyLength),
  ...(credential.kind === 'api_key'
    ? { 'x-api-key': credential.value }
    : { authorization: `Bearer ${credential.value}` }),
});

export const replyHeaders = ({ headers }: { headers: IncomingHttpHeaders }): OutgoingHttpHeaders =>
  copyExcept({ headers, dropped: ACCOUNT_RESPONSE });
