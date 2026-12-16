import { touchesGithubDir } from '../../../entities/github-path-guard.ts';
import { COMMIT_SUBJECT_MAX_LENGTH } from '../../../entities/run-constants.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import { attempt, halted, proceed, type Prepared, type RunContext, type Step } from './context.ts';
import { failRun } from './records.ts';
import { cloneUrl } from './repo-address.ts';

const WHITESPACE = /\s+/g;
const PUBLISH_CHECKOUT_HEAD = 'HEAD';

const commitSubject = ({ ctx }: { ctx: RunContext }): string => {
  const { issueNumber, title } = ctx.claim.ticket;
  const subject = `${issueNumber}: ${title.replace(WHITESPACE, ' ').trim()}`;

  return Array.from(subject).slice(0, COMMIT_SUBJECT_MAX_LENGTH).join('');
};

// A blank export is the session's failure, which the next session retries, not the run's.
export const NOTHING_CHANGED = 'nothing-changed';

export const refuse = async ({ ctx, message }: { ctx: RunContext; message: string }) =>
  halted({ run: await failRun({ ctx, message }) });

// Gate one reads the patch text before anything is cloned or applied. It over-reports, which is
// the safe direction: a patch that merely quotes a `.github/` header is refused too. The export
// runs `git add -A` in its own container, so host git never runs in the session checkout. It
// resolves with the patch, or NOTHING_CHANGED, which no git patch can equal.
export const stagePatch = async ({
  ctx,
  prepared,
}: {
  ctx: RunContext;
  prepared: Prepared;
}): Promise<Step<string>> => {
  const { sandbox, git } = ctx.ports;
  const exported = await attempt({
    ctx,
    what: 'patch export',
    action: () =>
      sandbox.exportPatch({
        runId: ctx.claim.run.id,
        sessionCheckoutPath: prepared.sessionCheckoutPath,
        baseCommit: prepared.baseCommit,
        signal: ctx.signal,
      }),
  });

  // A stop during the export ends the run here, before the clone, the token and the apply.
  if (ctx.signal.aborted) {
    return refuse({ ctx, message: RUN_FAILURES.stoppedByOperator });
  }

  if (!exported.ok) {
    return refuse({ ctx, message: RUN_FAILURES.publishFailed });
  }

  const patch = exported.value;

  if (patch.trim() === '') {
    return proceed(NOTHING_CHANGED);
  }

  const named = await attempt({
    ctx,
    what: 'patch paths',
    action: () => git.exportPatchPaths({ patch }),
  });

  if (!named.ok) {
    return refuse({ ctx, message: RUN_FAILURES.publishFailed });
  }

  if (touchesGithubDir({ paths: named.value })) {
    ctx.runLog.write('Refused: the patch names a path under .github/');

    return refuse({ ctx, message: RUN_FAILURES.githubDirChanged });
  }

  return proceed(patch);
};

// A fresh clone, so nothing the agent left in `.git` or a hook can run on the host. The default
// branch may have moved since the checkout, so the branch is cut from the commit the checks ran
// against: the clone keeps full history, so that commit is in it. Publishing any other base would
// publish untested code.
const freshClone = async ({
  ctx,
  prepared,
  token,
}: {
  ctx: RunContext;
  prepared: Prepared;
  token: string;
}): Promise<void> => {
  const { git } = ctx.ports;

  await git.cloneBranch({
    url: cloneUrl({ ctx }),
    branch: prepared.defaultBranch,
    dir: prepared.publishPath,
    token,
    ...ctx.limits,
  });

  // The push names this branch, so it has to exist here, not only in the agent's checkout. git
  // refuses a start point that is not a commit in this clone; the check after it holds a port
  // that ignored the start point to the same base.
  await git.createBranch({
    dir: prepared.publishPath,
    branch: prepared.branch,
    startPoint: prepared.baseCommit,
    ...ctx.limits,
  });

  const head = await git.headCommit({ dir: prepared.publishPath, ...ctx.limits });

  if (head !== prepared.baseCommit) {
    throw new Error('The publish clone is not on the commit the checks ran against');
  }
};

// Gate two reads what git actually committed, exactly, and runs before the push whatever gate
// one said.
export const commitPatch = async ({
  ctx,
  prepared,
  patch,
  token,
}: {
  ctx: RunContext;
  prepared: Prepared;
  patch: string;
  token: string;
}): Promise<Step<'committed'>> => {
  const { git, github } = ctx.ports;
  const committed = await attempt({
    ctx,
    what: 'commit',
    action: async () => {
      await freshClone({ ctx, prepared, token });

      return git.applyAndCommit({
        dir: prepared.publishPath,
        patch,
        message: commitSubject({ ctx }),
        author: await github.botIdentity(ctx.limits),
        ...ctx.limits,
      });
    },
  });

  if (!committed.ok) {
    return refuse({ ctx, message: RUN_FAILURES.publishFailed });
  }

  if (committed.value === 'empty') {
    return refuse({ ctx, message: RUN_FAILURES.nothingChanged });
  }

  const changed = await attempt({
    ctx,
    what: 'changed paths',
    action: () =>
      git.changedPaths({
        dir: prepared.publishPath,
        base: prepared.baseCommit,
        head: PUBLISH_CHECKOUT_HEAD,
        ...ctx.limits,
      }),
  });

  if (!changed.ok) {
    return refuse({ ctx, message: RUN_FAILURES.publishFailed });
  }

  if (touchesGithubDir({ paths: changed.value })) {
    ctx.runLog.write('Refused: the commit changes a path under .github/');

    return refuse({ ctx, message: RUN_FAILURES.githubDirChanged });
  }

  return proceed('committed');
};
