import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config/index.ts';

const BASE_URL = 'http://localhost:3100';
const PUBLIC_KEY = 'pk-lf-test-public';
const SECRET_KEY = 'sk-lf-test-secret-do-not-echo';
const PROJECT_ID = 'project-1';
const WORKER_VARIABLES = {
  LANGFUSE_BASE_URL: BASE_URL,
  LANGFUSE_PUBLIC_KEY: PUBLIC_KEY,
  LANGFUSE_SECRET_KEY: SECRET_KEY,
};
const TOGETHER_MESSAGE =
  'LANGFUSE_BASE_URL, LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY must be set together';
const PROJECT_NEEDS_BASE_MESSAGE = 'LANGFUSE_BASE_URL is required when LANGFUSE_PROJECT_ID is set';

const errorMessage = ({ env }: { env: NodeJS.ProcessEnv }) => {
  try {
    loadConfig({ env });
  } catch (error) {
    return String(error);
  }

  return '';
};

describe('loadConfig, Langfuse', () => {
  it('no Langfuse variables means tracing and trace links are off', () => {
    const config = loadConfig({ env: {} });

    expect(config.tracing).toBeNull();
    expect(config.traceLinks).toBeNull();
  });

  it('empty Langfuse variables count as unset', () => {
    const env = {
      LANGFUSE_BASE_URL: '',
      LANGFUSE_PUBLIC_KEY: '',
      LANGFUSE_SECRET_KEY: '',
      LANGFUSE_PROJECT_ID: '',
    };

    expect(() => loadConfig({ env })).not.toThrow();
    expect(loadConfig({ env }).tracing).toBeNull();
    expect(loadConfig({ env }).traceLinks).toBeNull();
  });

  it('the three worker variables together turn tracing on', () => {
    const config = loadConfig({ env: WORKER_VARIABLES });

    expect(config.tracing).toEqual({
      baseUrl: BASE_URL,
      publicKey: PUBLIC_KEY,
      secretKey: SECRET_KEY,
    });
    expect(config.traceLinks).toBeNull();
  });

  it.each(Object.keys(WORKER_VARIABLES))(
    'some but not all of the worker variables is refused: %s missing',
    (missing) => {
      const env = { ...WORKER_VARIABLES, [missing]: undefined };
      const message = errorMessage({ env });

      expect(message).toContain(TOGETHER_MESSAGE);
      expect(message).not.toContain(SECRET_KEY);
    },
  );

  it.each(['LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY', 'LANGFUSE_BASE_URL'])(
    'a lone %s is refused',
    (name) => {
      const env = { [name]: name === 'LANGFUSE_BASE_URL' ? BASE_URL : PUBLIC_KEY };

      expect(errorMessage({ env })).toContain(TOGETHER_MESSAGE);
    },
  );

  it('a project id without a base URL is refused', () => {
    expect(errorMessage({ env: { LANGFUSE_PROJECT_ID: PROJECT_ID } })).toContain(
      PROJECT_NEEDS_BASE_MESSAGE,
    );
  });

  it('a base URL and a project id turn trace links on, and tracing stays off', () => {
    const config = loadConfig({
      env: { LANGFUSE_BASE_URL: BASE_URL, LANGFUSE_PROJECT_ID: PROJECT_ID },
    });

    expect(config.traceLinks).toEqual({ baseUrl: BASE_URL, projectId: PROJECT_ID });
    expect(config.tracing).toBeNull();
  });

  it('a project id does not excuse a missing key', () => {
    const env = {
      LANGFUSE_BASE_URL: BASE_URL,
      LANGFUSE_PUBLIC_KEY: PUBLIC_KEY,
      LANGFUSE_PROJECT_ID: PROJECT_ID,
    };

    expect(errorMessage({ env })).toContain(TOGETHER_MESSAGE);
  });

  it('a base URL that is not http or https is refused', () => {
    for (const baseUrl of ['ftp://localhost:3100', 'localhost:3100', 'not a url']) {
      const env = { ...WORKER_VARIABLES, LANGFUSE_BASE_URL: baseUrl };

      expect(errorMessage({ env })).toContain('LANGFUSE_BASE_URL');
    }
  });

  it('a trailing slash is dropped from the base URL', () => {
    const config = loadConfig({
      env: {
        ...WORKER_VARIABLES,
        LANGFUSE_BASE_URL: `${BASE_URL}/`,
        LANGFUSE_PROJECT_ID: PROJECT_ID,
      },
    });

    expect(config.tracing?.baseUrl).toBe(BASE_URL);
    expect(config.traceLinks?.baseUrl).toBe(BASE_URL);
  });
});
