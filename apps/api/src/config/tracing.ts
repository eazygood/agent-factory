import { z } from 'zod';

import type { LangfuseSettings } from '../adapters/tracing/langfuse-tracing-adapter.ts';

const TRAILING_SLASHES = /\/+$/;
const TOGETHER_NAMES = ['LANGFUSE_BASE_URL', 'LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY'] as const;
const TOGETHER_MESSAGE =
  'LANGFUSE_BASE_URL, LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY must be set together';
const PROJECT_NEEDS_BASE_MESSAGE = 'LANGFUSE_BASE_URL is required when LANGFUSE_PROJECT_ID is set';
const KEYS_NEEDED_FOR_LINKS_MESSAGE =
  'LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY are required when LANGFUSE_BASE_URL and LANGFUSE_PROJECT_ID are set';

// Read for every agent: the API builds trace links from the same variables, whichever agent it
// serves, so a wrong value is refused rather than ignored.
export const TRACING_ENV_SHAPE = {
  LANGFUSE_BASE_URL: z.url({ protocol: /^https?$/ }).optional(),
  LANGFUSE_PUBLIC_KEY: z.string().optional(),
  LANGFUSE_SECRET_KEY: z.string().optional(),
  LANGFUSE_PROJECT_ID: z.string().optional(),
};

const TRACING_ENV_NAMES = Object.keys(TRACING_ENV_SHAPE);

export type TracingEnv = z.infer<z.ZodObject<typeof TRACING_ENV_SHAPE>>;

export type TraceLinksConfig = { baseUrl: string; projectId: string };

// People copy .env.example and leave `KEY=` lines; for these variables that means unset.
export const omitEmptyTracingVars = ({ env }: { env: NodeJS.ProcessEnv }): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(env).filter(
      ([name, value]) => !(TRACING_ENV_NAMES.includes(name) && value === ''),
    ),
  );

const withoutTrailingSlash = ({ url }: { url: string }): string =>
  url.replace(TRAILING_SLASHES, '');

// The issues name variables and carry fixed messages, never a value: the secret key must not
// reach an error.
export const addTracingIssues = ({ env, ctx }: { env: TracingEnv; ctx: z.RefinementCtx }) => {
  const missing = TOGETHER_NAMES.filter((name) => !env[name]);
  const hasKey = Boolean(env.LANGFUSE_PUBLIC_KEY || env.LANGFUSE_SECRET_KEY);
  // A base URL and a project id are all the API needs for its links: no keys, no tracing.
  const isLinksOnly = !hasKey && Boolean(env.LANGFUSE_BASE_URL && env.LANGFUSE_PROJECT_ID);
  const isPartlySet = missing.length > 0 && missing.length < TOGETHER_NAMES.length;

  if (isPartlySet && !isLinksOnly) {
    ctx.addIssue({ code: 'custom', path: [missing[0] ?? ''], message: TOGETHER_MESSAGE });
  }

  if (env.LANGFUSE_PROJECT_ID && !env.LANGFUSE_BASE_URL) {
    ctx.addIssue({
      code: 'custom',
      path: ['LANGFUSE_BASE_URL'],
      message: PROJECT_NEEDS_BASE_MESSAGE,
    });
  }
};

export const tracingConfig = ({ env }: { env: TracingEnv }): LangfuseSettings | null => {
  const {
    LANGFUSE_BASE_URL: baseUrl,
    LANGFUSE_PUBLIC_KEY: publicKey,
    LANGFUSE_SECRET_KEY: secretKey,
  } = env;

  if (!baseUrl || !publicKey || !secretKey) {
    return null;
  }

  return { baseUrl: withoutTrailingSlash({ url: baseUrl }), publicKey, secretKey };
};

export const traceLinksConfig = ({ env }: { env: TracingEnv }): TraceLinksConfig | null => {
  const { LANGFUSE_BASE_URL: baseUrl, LANGFUSE_PROJECT_ID: projectId } = env;

  if (!baseUrl || !projectId) {
    return null;
  }

  return { baseUrl: withoutTrailingSlash({ url: baseUrl }), projectId };
};

// loadConfig accepts the API's two variables alone, so it cannot refuse them. A worker that has
// links but no keys would run untraced without a word, so it stops here instead.
export const assertWorkerCanTraceWhenTraceLinksAreSet = ({
  config,
}: {
  config: { tracing: LangfuseSettings | null; traceLinks: TraceLinksConfig | null };
}): void => {
  if (config.traceLinks !== null && config.tracing === null) {
    throw new Error(KEYS_NEEDED_FOR_LINKS_MESSAGE);
  }
};
