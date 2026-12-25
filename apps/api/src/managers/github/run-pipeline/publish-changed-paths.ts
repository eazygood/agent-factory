import { touchesGithubDir, touchesProtectedPath } from '../../../entities/github-path-guard.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import { settle } from './context.ts';
import {
  publishDone,
  publishEnded,
  publishRetryable,
  type PublishAttemptResult,
} from './publish-attempt.ts';
import type { PublishTarget } from './publish-clone.ts';
import { endRun } from './records.ts';

// Gate two reads what the commit changes against the base, exactly, and runs before the push
// whatever gate one said.
export const checkChangedPaths = async ({
  ctx,
  prepared,
  commit,
}: PublishTarget & { commit: string }): Promise<PublishAttemptResult<'checked'>> => {
  const changed = await settle({
    ctx,
    what: 'changed paths',
    action: () =>
      ctx.ports.git.changedPaths({
        dir: prepared.publishPath,
        base: prepared.baseCommit,
        head: commit,
        ...ctx.limits,
      }),
  });

  if (!changed.ok) {
    return publishRetryable;
  }

  if (changed.value.length === 0) {
    return publishEnded(await endRun({ ctx, message: RUN_FAILURES.nothingChanged }));
  }

  if (touchesGithubDir({ paths: changed.value })) {
    ctx.runLog.write('Refused: the commit changes a path under .github/');

    return publishEnded(await endRun({ ctx, message: RUN_FAILURES.githubDirChanged }));
  }

  if (touchesProtectedPath({ paths: changed.value, protectedPaths: prepared.protectedPaths })) {
    ctx.runLog.write('Refused: the commit changes a protected path');

    return publishEnded(await endRun({ ctx, message: RUN_FAILURES.protectedPathChanged }));
  }

  return publishDone('checked');
};
