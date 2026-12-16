import { BlockList, isIP } from 'node:net';

import { REFUSED_BIND_HOSTS } from './proxy-constants.ts';

const BRACKETED = /^\[(.*)\]$/;
const ZONE_ID = /%.*$/;

type Family = 'ipv4' | 'ipv6';

const familyOf = ({ address }: { address: string }): Family | null => {
  const version = isIP(address);

  if (version === 0) {
    return null;
  }

  return version === 4 ? 'ipv4' : 'ipv6';
};

// A BlockList compares addresses, not spellings: `0:0:0:0:0:0:0:0` equals `::`, and an
// IPv4-mapped `::ffff:0.0.0.0` equals `0.0.0.0`.
const wildcards = new BlockList();

for (const host of REFUSED_BIND_HOSTS) {
  const family = familyOf({ address: host });

  if (family !== null) {
    wildcards.addAddress(host, family);
  }
}

export const normalizeHost = ({ host }: { host: string }): string =>
  host.trim().replace(BRACKETED, '$1').replace(ZONE_ID, '');

// A name is not judged here: `0` and `0x0` are names to isIP but resolve to 0.0.0.0, so the
// caller checks the address the server actually bound.
export const isWildcardHost = ({ host }: { host: string }): boolean => {
  const normalized = normalizeHost({ host });
  const family = familyOf({ address: normalized });

  if (family === null) {
    return REFUSED_BIND_HOSTS.includes(normalized);
  }

  return wildcards.check(normalized, family);
};

// Browsers and URL parsers want an IPv6 literal in brackets inside a URL.
export const hostForUrl = ({ host }: { host: string }): string => {
  const normalized = normalizeHost({ host });

  return isIP(normalized) === 6 ? `[${normalized}]` : normalized;
};
