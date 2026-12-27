import { describe, expect, it } from 'vitest';

import {
  AGENT_IMAGE,
  AGENT_MAX_TURNS,
  AGENT_TIMEOUT_MS,
} from '../../src/entities/run-constants.ts';
import { createSandbox } from '../../src/adapters/sandbox-adapter.ts';
import { fakeRunContainer } from '../support/fake-run-container.ts';
import { CONTAINER_OWNER } from '../support/container-fixtures.ts';
import { CHECK_ISOLATION } from '../support/sandbox-check-fixtures.ts';
import {
  AGENT_NETWORK,
  API_KEY,
  WORKSPACE,
  runAgent,
  ticket,
} from '../support/headless-agent-fixtures.ts';

const WATCHDOG_PREFIX = ['agent-watchdog', '60', '1920', '/run/factory/alive', '--'];
const BASE_COMMIT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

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
    expect(AGENT_IMAGE).toBe('agent-factory-agent:3');
    expect(AGENT_TIMEOUT_MS).toBe(1_800_000);
  });

  it('passes the isolation env to the container and no ANTHROPIC_API_KEY of its own', async () => {
    const env = {
      ANTHROPIC_BASE_URL: 'http://gate:8080',
      ANTHROPIC_AUTH_TOKEN: 'stand-in-token',
    };
    const { runContainer } = await runAgent({
      container: {},
      isolation: { network: AGENT_NETWORK, env },
    });
    const passed = runContainer.mock.calls[0]?.[0].env;

    expect(passed).toEqual(env);
    expect(passed).not.toHaveProperty('ANTHROPIC_API_KEY');
  });

  it('joins the network its isolation names, never bridge, with no extra network or host entry', async () => {
    const { runContainer } = await runAgent({ container: {} });
    const input = runContainer.mock.calls[0]?.[0];

    expect(input?.network).toBe(AGENT_NETWORK);
    expect(input?.extraNetworks).toBeUndefined();
    expect(input?.addHosts).toBeUndefined();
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

  it('runs claude headless as an argv array of fixed flags, the prompt on stdin', async () => {
    const { runContainer } = await runAgent({ container: {} });
    const command = runContainer.mock.calls[0]?.[0].command ?? [];
    const claude = command.slice(WATCHDOG_PREFIX.length);

    expect(claude.slice(0, 2)).toEqual(['claude', '-p']);
    expect(runContainer.mock.calls[0]?.[0].stdin).toContain(ticket.title);
    expect(runContainer.mock.calls[0]?.[0].stdin).toContain(ticket.body);
    expect(claude.slice(2)).toEqual([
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
    expect(input?.addHosts).toBeUndefined();
  });

  it('checks and export get no watchdog', async () => {
    const { runContainer, inputs } = fakeRunContainer();
    const sandbox = createSandbox({ runContainer, ...CONTAINER_OWNER });
    const signal = new AbortController().signal;

    await sandbox.runCheck({
      runId: 1,
      checkoutPath: WORKSPACE,
      command: 'pnpm test',
      timeoutMs: 1_000,
      isolation: CHECK_ISOLATION,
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
      expect(input.extraNetworks).toBeUndefined();
      expect(input.network).not.toBe('bridge');
    }

    expect(inputs[0]?.network).toBe(CHECK_ISOLATION.network);
    expect(inputs[1]?.network).toBe('none');
  });
});
