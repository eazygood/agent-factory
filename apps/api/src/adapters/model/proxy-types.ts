import type { ModelUsage } from '../../entities/model-usage.ts';
import type { SessionClosed } from '../../entities/model-session.ts';
import type { MeteredCall } from '../../entities/run-tracing.ts';
import type { Logger } from '../../types.ts';

export type CredentialKind = 'api_key' | 'openrouter';

export type ProxyCredential = { kind: CredentialKind; value: string };

export type ProxySession = {
  env: Record<string, string>;
  billing: 'api_key';
  standIn: string;
};

export type ModelProxy = {
  start: () => Promise<void>;
  // `host:port` as a container reaches it; the gate forwards there. Throws before `start`.
  upstreamAddress: () => string;
  openSession: (input: {
    runId: number;
    allowance: number;
    onUsage: (usage: ModelUsage) => void;
    onCall: (call: MeteredCall) => void;
  }) => ProxySession;
  closeSession: (input: { runId: number }) => Promise<SessionClosed>;
  stop: () => Promise<void>;
};

// Only tests lower these, to reach the limits without a ten-megabyte body or a ten-minute wait.
export type ProxyLimits = { maxRequestBytes?: number; upstreamTimeoutMs?: number };

export type CreateModelProxyInput = {
  credential: ProxyCredential;
  bindHost: string;
  connectHost: string;
  port?: number;
  upstreamUrl?: string;
  logger: Logger;
  limits?: ProxyLimits | undefined;
};
