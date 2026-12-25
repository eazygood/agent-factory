import { describe, expect, it } from 'vitest';

import { decideConnect, isPublicAddress, parseHostsFile } from '../../src/gate/gate-rules.ts';

const NPM = 'registry.npmjs.org';
const PUBLIC_ADDRESS = '104.16.0.1';

const resolverOf = ({ answers }: { answers: Record<string, string[]> }) => {
  const calls: string[] = [];
  const resolve = (host: string): Promise<string[]> => {
    calls.push(host);
    const found = answers[host];
    return found ? Promise.resolve(found) : Promise.reject(new Error('ENOTFOUND'));
  };
  return { calls, resolve };
};

const decide = ({
  target,
  allowedHosts = [NPM],
  answers = { [NPM]: [PUBLIC_ADDRESS] },
}: {
  target: string;
  allowedHosts?: string[];
  answers?: Record<string, string[]>;
}) => {
  const resolver = resolverOf({ answers });
  return { resolver, result: decideConnect({ target, allowedHosts, resolve: resolver.resolve }) };
};

describe('decideConnect', () => {
  it('allows a listed name on 443 and returns the address it resolved', async () => {
    const { result } = decide({ target: `${NPM}:443` });

    await expect(result).resolves.toEqual({ allowed: true, address: PUBLIC_ADDRESS });
  });

  it('refuses a name that is not listed and never resolves it', async () => {
    const { resolver, result } = decide({ target: 'example.com:443', allowedHosts: [] });

    await expect(result).resolves.toEqual({
      allowed: false,
      reason: 'not_listed',
      host: 'example.com',
    });
    expect(resolver.calls).toEqual([]);
  });

  it.each([
    [`${NPM}:80`, 'port'],
    [`${NPM}:8443`, 'port'],
    [`${NPM}:0443`, 'port'],
    [`${NPM}:443abc`, 'bad_target'],
    [NPM, 'bad_target'],
    [`${NPM}:`, 'bad_target'],
    ['[::1]:443', 'bad_target'],
    ['1.1.1.1:443', 'bad_target'],
    [`Registry.NPMJS.org:443`, 'bad_target'],
    [`${NPM}.:443`, 'bad_target'],
    ['', 'bad_target'],
  ])('refuses %j as %s without resolving', async (target, reason) => {
    const { resolver, result } = decide({ target });

    await expect(result).resolves.toMatchObject({ allowed: false, reason });
    expect(resolver.calls).toEqual([]);
  });

  it('gives no host for a target it cannot parse', async () => {
    const { result } = decide({ target: '1.1.1.1:443' });

    await expect(result).resolves.toMatchObject({ host: null });
  });

  it.each([
    '127.0.0.1',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '169.254.169.254',
    '10.0.0.5',
    '172.16.0.1',
    '192.168.1.1',
    '100.64.0.1',
    '0.0.0.0',
    '::',
    'fe80::1',
    'fd00::1',
    '224.0.0.1',
    'not-an-address',
  ])('refuses a listed name that resolves to %s', async (address) => {
    const { result } = decide({ target: `${NPM}:443`, answers: { [NPM]: [address] } });

    await expect(result).resolves.toMatchObject({ allowed: false, reason: 'private_address' });
  });

  it('refuses when one of several addresses is private', async () => {
    const { result } = decide({
      target: `${NPM}:443`,
      answers: { [NPM]: [PUBLIC_ADDRESS, '10.0.0.5'] },
    });

    await expect(result).resolves.toMatchObject({ allowed: false, reason: 'private_address' });
  });

  it('refuses a name that does not resolve, or resolves to nothing', async () => {
    await expect(decide({ target: `${NPM}:443`, answers: {} }).result).resolves.toMatchObject({
      allowed: false,
      reason: 'unresolved',
    });
    await expect(
      decide({ target: `${NPM}:443`, answers: { [NPM]: [] } }).result,
    ).resolves.toMatchObject({ allowed: false, reason: 'unresolved' });
  });

  it('lets a test widen the address rule, and only through the isPublic argument', async () => {
    const resolver = resolverOf({ answers: { [NPM]: ['127.0.0.1'] } });
    const result = await decideConnect({
      target: `${NPM}:443`,
      allowedHosts: [NPM],
      resolve: resolver.resolve,
      isPublic: () => true,
    });

    expect(result).toEqual({ allowed: true, address: '127.0.0.1' });
  });
});

describe('isPublicAddress', () => {
  it.each(['1.1.1.1', '104.16.0.1', '2606:4700::1111'])('accepts %s', (address) => {
    expect(isPublicAddress({ address })).toBe(true);
  });
});

describe('parseHostsFile', () => {
  it('keeps one valid name per line and drops blanks and junk', () => {
    const text = `${NPM}\n\n  github.com  \nGitHub.com\na b\n1.1.1.1\n${NPM}\r\nbad_name.com\n`;

    expect(parseHostsFile({ text })).toEqual([NPM, 'github.com', NPM]);
  });

  it('reads an empty file as no hosts', () => {
    expect(parseHostsFile({ text: '' })).toEqual([]);
  });
});
