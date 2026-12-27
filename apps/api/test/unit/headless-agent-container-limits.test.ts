import { afterEach, describe, expect, it, vi } from 'vitest';

import { EMPTY_CONVERSATION } from '../../src/entities/run-conversation.ts';
import { FIRST_SESSION_BRIEF } from '../../src/entities/coding-agent.ts';
import { NO_NETWORK_ISOLATION } from '../../src/entities/run-isolation.ts';
import { CONTAINER_OWNER } from '../support/container-fixtures.ts';
import {
  WORKSPACE,
  makeControlDir,
  scriptedContainer,
  startAgent,
  ticket,
} from '../support/headless-agent-fixtures.ts';

const RUN_CONSTANTS_MODULE = '../../src/entities/run-constants.ts';
const HALF_SECOND_TIMEOUT_MS = 1_800_500;
const WATCHDOG_SECONDS_INDEX = 2;

describe('createHeadlessAgent hard limit for the watchdog', () => {
  afterEach(() => {
    vi.doUnmock(RUN_CONSTANTS_MODULE);
    vi.resetModules();
  });

  it('is a whole number of seconds, because the watchdog rejects a decimal', async () => {
    vi.resetModules();
    vi.doMock(RUN_CONSTANTS_MODULE, async (importOriginal) => ({
      ...(await importOriginal<Record<string, unknown>>()),
      AGENT_TIMEOUT_MS: HALF_SECOND_TIMEOUT_MS,
    }));
    const { createHeadlessAgent } = await import('../../src/adapters/headless-agent-adapter.ts');
    const runContainer = scriptedContainer({});

    await createHeadlessAgent({ runContainer, ...CONTAINER_OWNER }).workTicket({
      ticket,
      brief: FIRST_SESSION_BRIEF,
      workspacePath: WORKSPACE,
      controlPath: makeControlDir(),
      signal: new AbortController().signal,
      conversation: EMPTY_CONVERSATION,
      runId: 1,
      isolation: NO_NETWORK_ISOLATION,
      writeLog: () => undefined,
      reportStep: () => Promise.resolve(),
    });

    expect(runContainer.mock.calls[0]?.[0].command[WATCHDOG_SECONDS_INDEX]).toBe('1921');
  });
});

describe('createHeadlessAgent failures before or around the container', () => {
  it('throws a plain Error, without starting a container, when there is no workspace', async () => {
    const { work, runContainer } = startAgent({ container: {}, workspacePath: null });

    await expect(work).rejects.toThrow(Error);
    await expect(work).rejects.toThrow(/workspace/i);
    expect(runContainer).not.toHaveBeenCalled();
  });

  it('lets a failure to start the container bubble', async () => {
    const { work } = startAgent({ container: { reject: new Error('docker is missing') } });

    await expect(work).rejects.toThrow('docker is missing');
  });
});
