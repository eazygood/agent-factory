import type { SandboxPort } from '../../src/entities/run-ports.ts';

export const SESSION_CHECKOUT_PATH = '/work/run-4/claim-1/session';
const RUN_ID = 4;
export const SANDBOX_CHECK_TIMEOUT_MS = 90_000;

export const checkInput = (overrides: Partial<Parameters<SandboxPort['runCheck']>[0]> = {}) => {
  const written: string[] = [];

  return {
    written,
    input: {
      runId: RUN_ID,
      sessionCheckoutPath: SESSION_CHECKOUT_PATH,
      command: 'pnpm test && echo "done; ok"',
      timeoutMs: SANDBOX_CHECK_TIMEOUT_MS,
      signal: new AbortController().signal,
      writeLog: (line: string) => {
        written.push(line);
      },
      ...overrides,
    },
  };
};
