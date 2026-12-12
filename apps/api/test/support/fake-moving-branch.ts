import type { GitPort } from '../../src/entities/run-ports.ts';
import { BASE_COMMIT } from './fake-run-ports.ts';

export const MOVED_TIP = 'e'.repeat(40);
export const AGENT_COMMIT = 'd'.repeat(40);

// A default branch that gains a commit after the run's checkout. Each clone starts at the tip it
// finds, and a branch cut from a start point starts there, as in git. The first clone is the
// agent's, the second is the publish clone.
export const defaultBranchMovingAfterCheckout = () => {
  const heads = new Map<string, string>();
  const tips = [BASE_COMMIT, MOVED_TIP];
  const parentsCommittedOn: string[] = [];

  const git: Partial<GitPort> = {
    cloneBranch: ({ dir }) => {
      heads.set(dir, tips.shift() ?? MOVED_TIP);

      return Promise.resolve();
    },
    createBranch: ({ dir, startPoint }) => {
      if (startPoint !== undefined) {
        heads.set(dir, startPoint);
      }

      return Promise.resolve();
    },
    headCommit: ({ dir }) => Promise.resolve(heads.get(dir) ?? ''),
    applyAndCommit: ({ dir }) => {
      parentsCommittedOn.push(heads.get(dir) ?? '');
      heads.set(dir, AGENT_COMMIT);

      return Promise.resolve('committed');
    },
  };

  return { git, parentsCommittedOn };
};
