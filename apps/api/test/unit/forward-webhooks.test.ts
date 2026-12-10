import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

const SCRIPT_PATH = fileURLToPath(new URL('../../src/cli/forward-webhooks.ts', import.meta.url));
const MISSING_SMEE_URL_MESSAGE = 'Set SMEE_URL in .env to your smee.io channel';
const execProcess = promisify(execFile);

describe('forward-webhooks', () => {
  // An empty environment, so neither the shell nor a .env of the developer's can supply a channel,
  // and nothing here ever reaches smee.io.
  it('exits 1 and names the variable to set when SMEE_URL is missing', async () => {
    const failure = await execProcess(process.execPath, [SCRIPT_PATH], { env: {} }).catch(
      (error: unknown) => error,
    );

    expect(failure).toMatchObject({
      code: 1,
      stdout: '',
      stderr: `${MISSING_SMEE_URL_MESSAGE}\n`,
    });
  });
});
