import { existsSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { parseProtectedPaths, touchesProtectedPath } from '../../src/entities/github-path-guard.ts';

const LIST =
  '# human-written\n\napps/api/migrations/\n  docker/  \r\napps/api/src/entities/budget.ts\n';
const protectedPaths = parseProtectedPaths({ text: LIST });

describe('parseProtectedPaths', () => {
  it('keeps one entry a line, without comments, blanks or surrounding space', () => {
    expect(protectedPaths).toEqual([
      'apps/api/migrations/',
      'docker/',
      'apps/api/src/entities/budget.ts',
    ]);
  });
});

describe('touchesProtectedPath', () => {
  it.each([
    'apps/api/migrations/20270101000001_x.ts',
    'docker/agent.Dockerfile',
    'Docker/agent.Dockerfile',
    './apps//api/migrations/x.ts',
    'apps/api/src/entities/budget.ts',
    'apps/api/src/entities/Budget.ts\r',
  ])('refuses %j', (path) => {
    expect(touchesProtectedPath({ paths: ['src/a.ts', path], protectedPaths })).toBe(true);
  });

  it.each([
    'apps/api/src/entities/budget.ts.bak',
    'apps/api/src/entities/budget.tsx',
    'apps/api/migrations-notes.md',
    'docs/docker/readme.md',
    'docker',
  ])('allows %j', (path) => {
    expect(touchesProtectedPath({ paths: [path], protectedPaths })).toBe(false);
  });

  it('refuses nothing when the list is empty', () => {
    expect(touchesProtectedPath({ paths: ['docker/x'], protectedPaths: [] })).toBe(false);
  });
});

// A renamed or moved file would silently lose its protection.
describe("this repository's protected list", () => {
  const root = new URL('../../../../', import.meta.url);
  const text = readFileSync(new URL('.github/factory-protected-paths', root), 'utf8');

  it.each(parseProtectedPaths({ text }))('names something that exists: %s', (entry) => {
    expect(existsSync(new URL(entry, root))).toBe(true);
  });
});
