import { z } from 'zod';

import { isWildcardHost } from '../adapters/model-proxy/proxy-bind.ts';
import type { ProxyCredential } from '../adapters/model-proxy/proxy-types.ts';

export const ANTHROPIC_KEY_VAR = 'FACTORY_ANTHROPIC_API_KEY';
const OPENROUTER_KEY_VAR = 'FACTORY_OPENROUTER_API_KEY';
const BIND_HOST_VAR = 'FACTORY_MODEL_PROXY_BIND_HOST';
const MODEL_VAR = 'FACTORY_AGENT_MODEL';

const DEFAULT_PROXY_BIND_HOST = '127.0.0.1';
// Docker Desktop and Colima both give a container this name for the machine it runs on.
const DEFAULT_PROXY_CONNECT_HOST = 'host.docker.internal';

// What a model id is written with. No slash and no space, so the value cannot read as a path or
// as two arguments wherever it ends up.
export const AGENT_MODEL_PATTERN = /^[a-z0-9][a-z0-9.\-]{0,63}$/;

const BOTH_KEYS_MESSAGE = `${ANTHROPIC_KEY_VAR} and ${OPENROUTER_KEY_VAR} are both set; set exactly one`;
const NO_KEY_MESSAGE = `One of ${ANTHROPIC_KEY_VAR} or ${OPENROUTER_KEY_VAR} is required when AGENT=claude-headless`;

export const MODEL_ENV_SHAPE = {
  FACTORY_ANTHROPIC_API_KEY: z.string().optional(),
  FACTORY_OPENROUTER_API_KEY: z.string().optional(),
  FACTORY_MODEL_PROXY_BIND_HOST: z.string().optional(),
  FACTORY_MODEL_PROXY_CONNECT_HOST: z.string().optional(),
  FACTORY_AGENT_MODEL: z.string().optional(),
};

// Messages name a variable and never its value: a key, or a host that was meant to be one, must
// not reach an error.
export const MODEL_FIELD_SCHEMAS = {
  FACTORY_ANTHROPIC_API_KEY: z.string().optional(),
  FACTORY_OPENROUTER_API_KEY: z.string().optional(),
  FACTORY_MODEL_PROXY_BIND_HOST: z
    .string()
    .default(DEFAULT_PROXY_BIND_HOST)
    .refine((host) => !isWildcardHost({ host }), {
      error: `${BIND_HOST_VAR} must name one interface, not a wildcard address`,
    }),
  FACTORY_MODEL_PROXY_CONNECT_HOST: z.string().default(DEFAULT_PROXY_CONNECT_HOST),
  FACTORY_AGENT_MODEL: z
    .string()
    .regex(
      AGENT_MODEL_PATTERN,
      `${MODEL_VAR} must be a model id of lowercase letters, digits, dots and hyphens, at most 64 characters`,
    )
    .optional(),
};

type CredentialVars = {
  FACTORY_ANTHROPIC_API_KEY?: string | undefined;
  FACTORY_OPENROUTER_API_KEY?: string | undefined;
};

// Exactly one key, and the variable it came from decides which provider it is sent to. A bare
// OPENROUTER_API_KEY is never read: it may be exported for another tool.
export const resolveCredential = ({
  env,
}: {
  env: CredentialVars;
}): { credential: ProxyCredential } | { issue: string } => {
  const anthropic = env.FACTORY_ANTHROPIC_API_KEY;
  const openrouter = env.FACTORY_OPENROUTER_API_KEY;

  if (anthropic && openrouter) {
    return { issue: BOTH_KEYS_MESSAGE };
  }

  if (anthropic) {
    return { credential: { kind: 'api_key', value: anthropic } };
  }

  if (openrouter) {
    return { credential: { kind: 'openrouter', value: openrouter } };
  }

  return { issue: NO_KEY_MESSAGE };
};
