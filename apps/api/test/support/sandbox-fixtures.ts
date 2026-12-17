import { base64Lines, fakeRunContainer, printing, stdout } from './fake-run-container.ts';

export const SESSION_CHECKOUT_PATH = '/work/run-4/claim-1/session';
export const BASE_COMMIT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

export const RUN_ID = 4;

export const exportInput = (
  overrides: { runId?: number; baseCommit?: string; signal?: AbortSignal } = {},
) => ({
  runId: RUN_ID,
  sessionCheckoutPath: SESSION_CHECKOUT_PATH,
  baseCommit: BASE_COMMIT,
  signal: new AbortController().signal,
  ...overrides,
});

// A container that prints `bytes` the way the export script does, then exits 0.
export const printingPatch = ({ bytes }: { bytes: Buffer }) =>
  fakeRunContainer({ script: printing({ lines: stdout({ lines: base64Lines({ bytes }) }) }) });
