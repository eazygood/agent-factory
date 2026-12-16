import { touchesGithubDir } from '../../../entities/github-path-guard.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import { refuse } from './commit.ts';
import { attempt, proceed, type Prepared, type RunContext, type Step } from './context.ts';

// A blank export is the session's failure, which the next session retries, not the run's.
export const NOTHING_CHANGED = 'nothing-changed';

// What the export container found in the session checkout. Only a stop halts the export, so a
// caller that can live without the patch decides for itself what a failure costs.
type PatchExport =
  { kind: 'patch'; patch: string } | { kind: 'nothing-changed' } | { kind: 'export-failed' };

// The export runs `git add -A` in its own container, so host git never runs in the session
// checkout.
const exportSessionPatch = async ({
  ctx,
  prepared,
}: {
  ctx: RunContext;
  prepared: Prepared;
}): Promise<Step<PatchExport>> => {
  const exported = await attempt({
    ctx,
    what: 'patch export',
    action: () =>
      ctx.ports.sandbox.exportPatch({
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
    return proceed({ kind: 'export-failed' });
  }

  return exported.value.trim() === ''
    ? proceed({ kind: 'nothing-changed' })
    : proceed({ kind: 'patch', patch: exported.value });
};

// Gate one reads the patch text before anything is cloned or applied. It over-reports, which is
// the safe direction: a patch that merely quotes a `.github/` header is refused too. A patch it
// cannot read is refused as well, so nothing unread is ever carried on or applied.
const gatePatch = async ({
  ctx,
  patch,
}: {
  ctx: RunContext;
  patch: string;
}): Promise<Step<string>> => {
  const named = await attempt({
    ctx,
    what: 'patch paths',
    action: () => ctx.ports.git.exportPatchPaths({ patch }),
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

// The session's patch, past gate one, for the checks and the publish. It resolves with
// NOTHING_CHANGED, which no git patch can equal, for a blank export. A failed export ends the run.
export const stagePatch = async ({
  ctx,
  prepared,
}: {
  ctx: RunContext;
  prepared: Prepared;
}): Promise<Step<string>> => {
  const exported = await exportSessionPatch({ ctx, prepared });

  if (!exported.ok) {
    return exported;
  }

  if (exported.value.kind === 'export-failed') {
    return refuse({ ctx, message: RUN_FAILURES.publishFailed });
  }

  if (exported.value.kind === 'nothing-changed') {
    return proceed(NOTHING_CHANGED);
  }

  return gatePatch({ ctx, patch: exported.value.patch });
};

// What a session that hit its time limit left, for the next session to build on. The export is
// a courtesy: a killed agent can leave git unable to run, so a failed or blank export keeps
// nothing and the run goes on. A patch it did get still passes gate one, and a stop still ends
// the run.
export const stageKeptPatch = async ({
  ctx,
  prepared,
}: {
  ctx: RunContext;
  prepared: Prepared;
}): Promise<Step<string | null>> => {
  const exported = await exportSessionPatch({ ctx, prepared });

  if (!exported.ok) {
    return exported;
  }

  if (exported.value.kind !== 'patch') {
    return proceed(null);
  }

  return gatePatch({ ctx, patch: exported.value.patch });
};
