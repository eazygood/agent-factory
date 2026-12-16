import { touchesGithubDir } from '../../../entities/github-path-guard.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import { refuse } from './commit.ts';
import { attempt } from './context.ts';
import {
  publishDone,
  publishEnded,
  publishRetryable,
  type PublishAttemptResult,
} from './publish-attempt.ts';
import type { PublishInput } from './publish-clone.ts';

// Gate two reads what the commit changes against the base, exactly, and runs before the push
// whatever gate one said.
export const checkChangedPaths = async ({
  ctx,
  prepared,
  commit,
}: Omit<PublishInput, 'token'> & { commit: string }): Promise<PublishAttemptResult<'checked'>> => {
  const changed = await attempt({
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
    return publishEnded(await refuse({ ctx, message: RUN_FAILURES.nothingChanged }));
  }

  if (touchesGithubDir({ paths: changed.value })) {
    ctx.runLog.write('Refused: the commit changes a path under .github/');

    return publishEnded(await refuse({ ctx, message: RUN_FAILURES.githubDirChanged }));
  }

  return publishDone('checked');
};
