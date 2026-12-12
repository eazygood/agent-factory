import { describe, expect, it } from 'vitest';

import {
  AGENT_IMAGE,
  AGENT_MAX_TURNS,
  AGENT_TIMEOUT_MS,
} from '../../src/entities/run-constants.ts';
import {
  API_KEY,
  WORKSPACE,
  runAgent,
  startAgent,
  ticket,
} from '../support/headless-agent-fixtures.ts';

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

  it('gives the container only the API key', async () => {
    const { runContainer } = await runAgent({ container: {} });

    expect(runContainer.mock.calls[0]?.[0].env).toEqual({ ANTHROPIC_API_KEY: API_KEY });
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

    expect(command.slice(0, 2)).toEqual(['claude', '-p']);
    expect(command[2]).toContain(ticket.title);
    expect(command[2]).toContain(ticket.body);
    expect(command.slice(3)).toEqual([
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
