import type { RunIsolation } from '../../src/entities/run-isolation.ts';
import type { SandboxPort } from '../../src/entities/run-ports.ts';

export const CHECK_CHECKOUT_PATH = '/work/run-4/claim-1/checks';
const RUN_ID = 4;
export const SANDBOX_CHECK_TIMEOUT_MS = 90_000;
// Not the fail-closed value, so a test can tell the adapter forwards what it is given.
export const CHECK_ISOLATION: RunIsolation = {
  network: 'agent-factory-test-run-net',
  env: { HTTPS_PROXY: 'http://gate:3128' },
};

export const checkInput = (overrides: Partial<Parameters<SandboxPort['runCheck']>[0]> = {}) => {
  const written: string[] = [];

  return {
    written,
    input: {
      runId: RUN_ID,
      checkoutPath: CHECK_CHECKOUT_PATH,
      command: 'pnpm test && echo "done; ok"',
      timeoutMs: SANDBOX_CHECK_TIMEOUT_MS,
      isolation: CHECK_ISOLATION,
      signal: new AbortController().signal,
      writeLog: (line: string) => {
        written.push(line);
      },
      ...overrides,
    },
  };
};
