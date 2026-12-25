import { defineConfig } from 'vitest/config';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgres://agent_factory:agent_factory@127.0.0.1:5432/agent_factory_test';

const DOCKER_TEST_TIMEOUT_MS = 180_000;

export default defineConfig({
  test: {
    unstubEnvs: true,
    unstubGlobals: true,
    projects: [
      { extends: true, test: { name: 'unit', include: ['test/unit/**/*.test.ts'] } },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['test/integration/**/*.test.ts'],
          // One schema, shared by every integration file; run them serially.
          fileParallelism: false,
          env: { DATABASE_URL: TEST_DATABASE_URL },
        },
      },
      {
        extends: true,
        test: {
          // Opt-in (`pnpm test:docker`): real containers, so it needs Docker and the agent image.
          name: 'docker',
          include: ['test/docker/**/*.test.ts'],
          fileParallelism: false,
          testTimeout: DOCKER_TEST_TIMEOUT_MS,
          hookTimeout: DOCKER_TEST_TIMEOUT_MS,
        },
      },
    ],
  },
});
