import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config/index.ts';

const BASE_URL = 'http://localhost:3100';
const LINKS_ONLY = { LANGFUSE_BASE_URL: BASE_URL, LANGFUSE_PROJECT_ID: 'project-1' };
const BASE_URL_PARTS_MESSAGE =
  'LANGFUSE_BASE_URL must not carry credentials, a query or a fragment';
const PROJECT_ID_MESSAGE =
  'LANGFUSE_PROJECT_ID may hold only letters, digits, hyphens and underscores';
const PLANTED = 'planted-do-not-echo';

const errorMessage = ({ env }: { env: NodeJS.ProcessEnv }) => {
  try {
    loadConfig({ env });
  } catch (error) {
    return String(error);
  }

  return '';
};

// The API puts both values into every trace link it builds.
describe('loadConfig, what goes into a trace link', () => {
  it.each([
    ['a username', `http://${PLANTED}@localhost:3100`],
    ['a password', `http://user:${PLANTED}@localhost:3100`],
    ['a query', `${BASE_URL}?token=${PLANTED}`],
    ['a fragment', `${BASE_URL}#${PLANTED}`],
  ])('a base URL with %s is refused, and the message never echoes it', (_part, baseUrl) => {
    const message = errorMessage({ env: { ...LINKS_ONLY, LANGFUSE_BASE_URL: baseUrl } });

    expect(message).toContain(BASE_URL_PARTS_MESSAGE);
    expect(message).not.toContain(PLANTED);
  });

  it('a base URL with a path is kept', () => {
    const baseUrl = `${BASE_URL}/langfuse`;
    const config = loadConfig({ env: { ...LINKS_ONLY, LANGFUSE_BASE_URL: baseUrl } });

    expect(config.traceLinks?.baseUrl).toBe(baseUrl);
  });

  it.each([
    ['a slash', `a/${PLANTED}`],
    ['a dot segment', `..${PLANTED}`],
    ['a query', `a?${PLANTED}`],
    ['a fragment', `a#${PLANTED}`],
    ['a space', `a ${PLANTED}`],
    ['an escape', `a%2F${PLANTED}`],
  ])('a project id with %s is refused, and the message never echoes it', (_part, projectId) => {
    const message = errorMessage({ env: { ...LINKS_ONLY, LANGFUSE_PROJECT_ID: projectId } });

    expect(message).toContain(PROJECT_ID_MESSAGE);
    expect(message).not.toContain(PLANTED);
  });

  it('a cuid-like project id is accepted', () => {
    const projectId = 'cm1abc_DEF-234';
    const config = loadConfig({ env: { ...LINKS_ONLY, LANGFUSE_PROJECT_ID: projectId } });

    expect(config.traceLinks?.projectId).toBe(projectId);
  });
});
