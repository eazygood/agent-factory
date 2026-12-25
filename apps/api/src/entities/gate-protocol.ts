import { isIP } from 'node:net';

// The gate runs inside the agent image with this one file copied beside it, so it imports
// nothing from the rest of the app.
export const GATE_MODEL_PORT = 8080;
export const GATE_CONNECT_PORT = 3128;
export const GATE_ALLOWED_PORT = 443;

export const GATE_HOSTS_FILE_ENV = 'GATE_HOSTS_FILE';
export const GATE_MODEL_UPSTREAM_ENV = 'GATE_MODEL_UPSTREAM';

export const GATE_READY_LINE = 'GATE_READY';
export const GATE_REFUSED_PREFIX = 'GATE_REFUSED ';

const DNS_NAME_MAX_LENGTH = 253;
const DNS_LABEL_MAX_LENGTH = 63;
const DNS_LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
const HAS_LETTER = /[a-z]/;

// Lower-case letters, digits, hyphens and dots only: no port, scheme, path, wildcard, trailing
// dot or IP literal. A name whose last label is all digits is refused too, because a resolver
// may read "127.1" or "0x7f.1" as an address.
export const isPlainDnsName = ({ name }: { name: string }): boolean => {
  if (name.length === 0 || name.length > DNS_NAME_MAX_LENGTH) return false;
  if (isIP(name) !== 0) return false;
  const labels = name.split('.');
  if (!HAS_LETTER.test(labels[labels.length - 1] ?? '')) return false;
  return labels.every((label) => label.length <= DNS_LABEL_MAX_LENGTH && DNS_LABEL.test(label));
};

export const refusalLine = ({ host }: { host: string }): string => `${GATE_REFUSED_PREFIX}${host}`;

export const parseRefusalLine = ({ line }: { line: string }): string | null => {
  if (!line.startsWith(GATE_REFUSED_PREFIX)) return null;
  const host = line.slice(GATE_REFUSED_PREFIX.length);
  return isPlainDnsName({ name: host }) ? host : null;
};
