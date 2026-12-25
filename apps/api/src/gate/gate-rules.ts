import { BlockList, isIP } from 'node:net';

import { GATE_ALLOWED_PORT, isPlainDnsName } from '../entities/gate-protocol.ts';

type Subnet = { network: string; prefix: number };

const NON_PUBLIC_IPV4: Subnet[] = [
  { network: '0.0.0.0', prefix: 8 },
  { network: '10.0.0.0', prefix: 8 },
  { network: '100.64.0.0', prefix: 10 },
  { network: '127.0.0.0', prefix: 8 },
  { network: '169.254.0.0', prefix: 16 },
  { network: '172.16.0.0', prefix: 12 },
  { network: '192.0.0.0', prefix: 24 },
  { network: '192.168.0.0', prefix: 16 },
  { network: '198.18.0.0', prefix: 15 },
  { network: '224.0.0.0', prefix: 4 },
  { network: '240.0.0.0', prefix: 4 },
];

// ::ffff:0:0/96 and 64:ff9b::/96 embed an IPv4 address, so a private one could hide in them.
const NON_PUBLIC_IPV6: Subnet[] = [
  { network: '::', prefix: 128 },
  { network: '::1', prefix: 128 },
  { network: '::ffff:0:0', prefix: 96 },
  { network: '64:ff9b::', prefix: 96 },
  { network: 'fc00::', prefix: 7 },
  { network: 'fe80::', prefix: 10 },
  { network: 'ff00::', prefix: 8 },
];

// One list per family: a single list reads every IPv4 address as ::ffff:a.b.c.d and the
// IPv4-mapped rule above would then refuse them all.
const listOf = ({ subnets, family }: { subnets: Subnet[]; family: 'ipv4' | 'ipv6' }): BlockList => {
  const list = new BlockList();
  for (const { network, prefix } of subnets) list.addSubnet(network, prefix, family);
  return list;
};
const nonPublicV4 = listOf({ subnets: NON_PUBLIC_IPV4, family: 'ipv4' });
const nonPublicV6 = listOf({ subnets: NON_PUBLIC_IPV6, family: 'ipv6' });

export const isPublicAddress = ({ address }: { address: string }): boolean => {
  const family = isIP(address);
  if (family === 4) return !nonPublicV4.check(address, 'ipv4');
  if (family === 6) return !nonPublicV6.check(address, 'ipv6');
  return false;
};

export const parseHostsFile = ({ text }: { text: string }): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((name) => isPlainDnsName({ name }));

export type ConnectRefusal =
  'bad_target' | 'port' | 'not_listed' | 'private_address' | 'unresolved';

export type ConnectDecision =
  | { allowed: true; address: string }
  | { allowed: false; reason: ConnectRefusal; host: string | null };

const refused = ({
  reason,
  host,
}: {
  reason: ConnectRefusal;
  host: string | null;
}): ConnectDecision => ({ allowed: false, reason, host });

const PORT_DIGITS = /^\d{1,5}$/;

// The list is checked before the name is resolved, so a refused name costs no DNS query and
// leaks nothing through one. The caller connects to the returned address, never to the name
// again, so a second answer from DNS cannot send the tunnel somewhere private.
export const decideConnect = async ({
  target,
  allowedHosts,
  resolve,
  isPublic = (address) => isPublicAddress({ address }),
}: {
  target: string;
  allowedHosts: string[];
  resolve: (host: string) => Promise<string[]>;
  isPublic?: (address: string) => boolean;
}): Promise<ConnectDecision> => {
  const split = target.lastIndexOf(':');
  const host = split < 0 ? '' : target.slice(0, split);
  const port = split < 0 ? '' : target.slice(split + 1);
  if (!isPlainDnsName({ name: host }) || !PORT_DIGITS.test(port)) {
    return refused({ reason: 'bad_target', host: null });
  }
  if (Number(port) !== GATE_ALLOWED_PORT || port.length > String(GATE_ALLOWED_PORT).length) {
    return refused({ reason: 'port', host });
  }
  if (!allowedHosts.includes(host)) return refused({ reason: 'not_listed', host });

  const addresses = await resolve(host).catch((): string[] => []);
  const [address] = addresses;
  if (address === undefined) return refused({ reason: 'unresolved', host });
  if (!addresses.every(isPublic)) return refused({ reason: 'private_address', host });
  return { allowed: true, address };
};
