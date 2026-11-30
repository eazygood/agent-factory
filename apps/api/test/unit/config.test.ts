import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config/index.ts';

describe('loadConfig', () => {
  it('defaults every setting for local development', () => {
    expect(loadConfig({ env: {} })).toEqual({
      databaseUrl: 'postgres://agent_factory:agent_factory@127.0.0.1:5432/agent_factory',
      logLevel: 'info',
      apiHost: '127.0.0.1',
      apiPort: 3000,
      agent: 'simulated',
      workerId: null,
      workerPollIntervalMs: 1000,
      simulatedStepDelayMs: 1500,
    });
  });

  it('accepts a postgresql:// url', () => {
    const config = loadConfig({ env: { DATABASE_URL: 'postgresql://u:p@h:5432/d' } });

    expect(config.databaseUrl).toBe('postgresql://u:p@h:5432/d');
  });

  it('rejects a non-postgres url', () => {
    expect(() => loadConfig({ env: { DATABASE_URL: 'mysql://u:p@h/d' } })).toThrow();
  });

  it('rejects an agent other than simulated', () => {
    expect(() => loadConfig({ env: { AGENT: 'claude' } })).toThrow();
  });

  it('takes WORKER_ID and rejects one with spaces', () => {
    expect(loadConfig({ env: { WORKER_ID: 'worker-test-a' } }).workerId).toBe('worker-test-a');
    expect(() => loadConfig({ env: { WORKER_ID: 'bad id' } })).toThrow();
  });

  it('rejects a zero poll interval', () => {
    expect(() => loadConfig({ env: { WORKER_POLL_INTERVAL_MS: '0' } })).toThrow();
  });
});
