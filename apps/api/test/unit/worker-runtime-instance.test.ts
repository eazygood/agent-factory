import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { instanceIdOf } from '../../src/worker/worker-runtime.ts';

const URL_OF = (suffix: string) =>
  `postgres://agent_factory:agent_factory@127.0.0.1:5432/${suffix}`;
const HOST = 'build-host-1';

describe('instanceIdOf', () => {
  it('is the first 12 hex characters of sha256 of "<database name>@<hostname>"', () => {
    const expected = createHash('sha256')
      .update(`agent_factory@${HOST}`)
      .digest('hex')
      .slice(0, 12);

    expect(instanceIdOf({ databaseUrl: URL_OF('agent_factory'), hostname: HOST })).toBe(expected);
    expect(expected).toMatch(/^[0-9a-f]{12}$/);
  });

  it('changes with the database name and with the host, and with nothing else in the URL', () => {
    const base = instanceIdOf({ databaseUrl: URL_OF('agent_factory'), hostname: HOST });
    const sameDatabase = instanceIdOf({
      databaseUrl: 'postgresql://someone:secret@db.internal:6543/agent_factory?sslmode=require',
      hostname: HOST,
    });

    expect(sameDatabase).toBe(base);
    expect(instanceIdOf({ databaseUrl: URL_OF('agent_factory_test'), hostname: HOST })).not.toBe(
      base,
    );
    expect(instanceIdOf({ databaseUrl: URL_OF('agent_factory'), hostname: 'other-host' })).not.toBe(
      base,
    );
  });

  it('does not put any part of the connection string into the id', () => {
    const id = instanceIdOf({ databaseUrl: URL_OF('agent_factory'), hostname: HOST });

    expect(id).not.toContain('agent_factory');
    expect(id).not.toContain('127.0.0.1');
  });

  it('refuses a URL that does not parse, without quoting it', () => {
    const attempt = () =>
      instanceIdOf({ databaseUrl: 'agent_factory:hunter2@not a url', hostname: HOST });

    expect(attempt).toThrow('DATABASE_URL is not a URL with a database name');
    expect(attempt).not.toThrow(/hunter2/);
  });
});
