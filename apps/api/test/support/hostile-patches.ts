import { describe, expect, it } from 'vitest';

import { exportPatchPaths } from '../../src/adapters/git/git-patch-paths.ts';
import type { useGitSandbox } from './git-fixtures.ts';

export type HostilePatch = {
  name: string;
  patch: string;
  // What real git stages for the patch. It pins each row to the change it claims to make.
  staged: string[];
};

export const patchOf = (...lines: string[]): string => `${lines.join('\n')}\n`;

// The guard that reads these names collapses "//" and drops a trailing "\r"; the parser hands
// the names back as the patch spells them, so the comparison does the same.
const reportedPaths = ({ patch }: { patch: string }): Set<string> =>
  new Set(exportPatchPaths({ patch }).map((path) => path.replace(/\/+/g, '/').replace(/\r$/, '')));

// The parser is a guard in front of `git apply --index`, so each row is judged by what real git
// does with it: every path git stages must be a path the parser reported.
export const describeAgainstRealGit = ({
  title,
  rows,
  sandbox,
}: {
  title: string;
  rows: HostilePatch[];
  sandbox: ReturnType<typeof useGitSandbox>;
}): void => {
  describe(title, () => {
    it.each(rows)('reports every path git stages: $name', ({ patch, staged }) => {
      const actual = sandbox.applyAndListStaged({ patch });

      expect([...actual].sort()).toEqual([...staged].sort());
      expect(actual.filter((path) => !reportedPaths({ patch }).has(path))).toEqual([]);
    });
  });
};
