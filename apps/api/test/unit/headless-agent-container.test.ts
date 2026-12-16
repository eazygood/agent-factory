import { afterEach, describe, expect, it, vi } from 'vitest';

import { FIRST_SESSION_BRIEF } from '../../src/entities/coding-agent.ts';
import {
  AGENT_IMAGE,
  AGENT_MAX_TURNS,
  AGENT_TIMEOUT_MS,
} from '../../src/entities/run-constants.ts';
import { createSandbox } from '../../src/adapters/sandbox-adapter.ts';
import { fakeRunContainer } from '../support/fake-run-container.ts';
import { CONTAINER_OWNER } from '../support/container-fixtures.ts';
import {
  ADD_HOSTS,
  API_KEY,
  WORKSPACE,
  makeControlDir,
  runAgent,
  scriptedContainer,
  startAgent,
  ticket,
} from '../support/headless-agent-fixtures.ts';

const WATCHDOG_PREFIX = ['agent-watchdog', '60', '1920', '/run/factory/alive', '--'];
const BASE_COMMIT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const RUN_CONSTANTS_MODULE = '../../src/entities/run-constants.ts';
const HALF_SECOND_TIMEOUT_MS = 1_800_500;
const WATCHDOG_SECONDS_INDEX = 2;

describe('createHeadlessAgent container call', () => {
  it('starts one container with the image, workspace, timeout and the caller signal', async () => {
    const controller = new AbortController();
    const { runContainer } = await runAgent({ container: {}, signal: controller.signal });

    expect(runContainer).toHaveBeenCalledTimes(1);
    const [input] = runContainer.mock.calls[0] ?? [];

    expect(input).toMatchObject({
      image: AGENT_IMAGE,
      workspacePath: WORKSPACE,
      timeoutMs: AGENT_TIMEOUT_MS,
    });
    expect(input?.signal).toBe(controller.signal);
    expect(AGENT_IMAGE).toBe('agent-factory-agent:1');
    expect(AGENT_TIMEOUT_MS).toBe(1_800_000);
  });

  it('passes env to the container and no ANTHROPIC_API_KEY of its own', async () => {
    const env = {
      ANTHROPIC_BASE_URL: 'http://host.docker.internal:7000',
      ANTHROPIC_AUTH_TOKEN: 'stand-in-token',
    };
    const { runContainer } = await runAgent({ container: {}, env });
    const passed = runContainer.mock.calls[0]?.[0].env;

    expect(passed).toEqual(env);
    expect(passed).not.toHaveProperty('ANTHROPIC_API_KEY');
  });

  it('names each container agent-factory-agent-<uuid>, differently every time', async () => {
    const first = await runAgent({ container: {} });
    const second = await runAgent({ container: {} });
    const nameOf = ({ call }: { call: typeof first }) => call.runContainer.mock.calls[0]?.[0].name;

    expect(nameOf({ call: first })).toMatch(
      /^agent-factory-agent-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(nameOf({ call: first })).not.toBe(nameOf({ call: second }));
  });

  it('runs claude headless as an argv array with the prompt as one item and the fixed flags', async () => {
    const { runContainer } = await runAgent({ container: {} });
    const command = runContainer.mock.calls[0]?.[0].command ?? [];
    const claude = command.slice(WATCHDOG_PREFIX.length);

    expect(claude.slice(0, 2)).toEqual(['claude', '-p']);
    expect(claude[2]).toContain(ticket.title);
    expect(claude[2]).toContain(ticket.body);
    expect(claude.slice(3)).toEqual([
      '--output-format',
      'stream-json',
      '--verbose',
      '--max-turns',
      String(AGENT_MAX_TURNS),
      '--allowedTools',
      'Read,Glob,Grep,Edit,Write,Bash',
      '--disallowedTools',
      'WebFetch,WebSearch',
      '--strict-mcp-config',
      '--mcp-config',
      '{"mcpServers":{}}',
      '--dangerously-skip-permissions',
    ]);
    expect(AGENT_MAX_TURNS).toBe(60);
  });

  it('keeps the API key out of the command', async () => {
    const { runContainer } = await runAgent({ container: {} });

    expect(JSON.stringify(runContainer.mock.calls[0]?.[0].command)).not.toContain(API_KEY);
  });
});

describe('createHeadlessAgent watchdog', () => {
  it('the agent command starts with the watchdog and the control mount is read-only', async () => {
    const { runContainer, controlPath } = await runAgent({ container: {} });
    const input = runContainer.mock.calls[0]?.[0];

    expect(input?.command.slice(0, WATCHDOG_PREFIX.length)).toEqual(WATCHDOG_PREFIX);
    expect(input?.command[WATCHDOG_PREFIX.length]).toBe('claude');
    expect(input?.mounts).toEqual([
      { hostPath: controlPath, containerPath: '/run/factory', readOnly: true },
    ]);
    expect(input?.addHosts).toEqual(ADD_HOSTS);
  });

  it('checks and export get no watchdog', async () => {
    const { runContainer, inputs } = fakeRunContainer();
    const sandbox = createSandbox({ runContainer, ...CONTAINER_OWNER });
    const signal = new AbortController().signal;

    await sandbox.runCheck({
      runId: 1,
      sessionCheckoutPath: WORKSPACE,
      command: 'pnpm test',
      timeoutMs: 1_000,
      signal,
      writeLog: () => undefined,
    });
    await sandbox.exportPatch({
      runId: 1,
      sessionCheckoutPath: WORKSPACE,
      baseCommit: BASE_COMMIT,
      signal,
    });

    expect(inputs).toHaveLength(2);

    for (const input of inputs) {
      expect(input.command).not.toContain('agent-watchdog');
      expect(input.mounts).toBeUndefined();
      expect(input.addHosts).toBeUndefined();
    }
  });
});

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

    await createHeadlessAgent({ runContainer, addHosts: ADD_HOSTS, ...CONTAINER_OWNER }).workTicket(
      {
        ticket,
        brief: FIRST_SESSION_BRIEF,
        workspacePath: WORKSPACE,
        controlPath: makeControlDir(),
        signal: new AbortController().signal,
        runId: 1,
        env: {},
        writeLog: () => undefined,
        reportStep: () => Promise.resolve(),
      },
    );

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
