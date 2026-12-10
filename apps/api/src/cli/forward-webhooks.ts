import SmeeClient from 'smee-client';
import { z } from 'zod';

import { API_PREFIX } from '../api-prefix.ts';
import { loadConfig } from '../config/index.ts';

const MISSING_SMEE_URL_MESSAGE = 'Set SMEE_URL in .env to your smee.io channel';
const WEBHOOK_PATH = `${API_PREFIX}/github/webhooks`;

const main = async () => {
  const { smeeUrl, apiHost, apiPort } = loadConfig({ env: process.env });

  if (smeeUrl === null) throw new Error(MISSING_SMEE_URL_MESSAGE);

  // The target is fixed: nothing else on this machine is reachable through the channel.
  const smee = new SmeeClient({
    source: smeeUrl,
    target: `http://${apiHost}:${apiPort}${WEBHOOK_PATH}`,
  });

  // `on`, not `once`: pnpm forwards the terminal's SIGINT, so Ctrl-C arrives twice. stop() is a
  // no-op once the connection is closed.
  const stop = () => void smee.stop();

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  // A failed first connection leaves the event source retrying, which would keep the process alive.
  await smee.start().catch(async (cause: unknown) => {
    await smee.stop();

    throw new Error(`Could not connect to ${smeeUrl}. Check SMEE_URL.`, { cause });
  });
};

try {
  await main();
} catch (error) {
  process.exitCode = 1;

  if (error instanceof z.ZodError) {
    console.error(z.prettifyError(error));
  } else {
    console.error(error instanceof Error ? error.message : String(error));
  }
}
