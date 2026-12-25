import type { ParseArgsOptionsConfig } from 'node:util';

import { z } from 'zod';

const NO_HOSTS = '(none)';

export const HOST_CHANGE_FLAGS = ['allow-host', 'disallow-host'] as const;

export const HOST_FLAG_OPTIONS = {
  'allow-host': { type: 'string', multiple: true },
  'disallow-host': { type: 'string', multiple: true },
} satisfies ParseArgsOptionsConfig;

// Only the shape is checked here; the API decides what a host name is.
export const HOST_ARGS_SHAPE = {
  'allow-host': z.array(z.string()).optional(),
  'disallow-host': z.array(z.string()).optional(),
};

export const hostRequestFrom = (args: { 'allow-host'?: string[]; 'disallow-host'?: string[] }) => ({
  allowHosts: args['allow-host'],
  disallowHosts: args['disallow-host'],
});

export const allowedHostsLine = ({ hosts }: { hosts: string[] }): string =>
  `Allowed hosts: ${hosts.join(', ') || NO_HOSTS}`;
