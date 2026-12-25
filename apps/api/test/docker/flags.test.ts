import { expect, it } from 'vitest';

import { createRunContainer } from '../../src/adapters/docker/docker-adapter.ts';
import { NO_NETWORK_ISOLATION } from '../../src/entities/run-isolation.ts';
import { agentContainerInput, describeIfDocker, docker } from './docker-support.ts';

const FOUR_GIB = 4 * 1024 ** 3;
const TWO_CPUS_IN_NANOS = 2_000_000_000;
const POLL_MS = 200;
const POLL_ATTEMPTS = 50;

const inspectWhenRunning = async (name: string): Promise<string> => {
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
    const found = await docker(['inspect', '--format', '{{json .HostConfig}}', name]).catch(
      () => null,
    );

    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }

  throw new Error('The container never appeared');
};

describeIfDocker('the flags Docker applied to a run container', () => {
  it('has no capabilities, no new privileges, a read-only root and the limits', async () => {
    const stop = new AbortController();
    const input = agentContainerInput({
      isolation: NO_NETWORK_ISOLATION,
      command: ['sleep', '60'],
      signal: stop.signal,
    });
    const running = createRunContainer()(input);

    try {
      const hostConfig: unknown = JSON.parse(await inspectWhenRunning(input.name));

      expect(hostConfig).toMatchObject({
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges'],
        ReadonlyRootfs: true,
        PidsLimit: 512,
        Memory: FOUR_GIB,
        MemorySwap: FOUR_GIB,
        NanoCpus: TWO_CPUS_IN_NANOS,
        NetworkMode: 'none',
      });
    } finally {
      stop.abort();
      await running;
    }
  });
});
