import { touchesGithubDir, touchesProtectedPath } from '../../../entities/github-path-guard.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import { proceed, settle, type Prepared, type RunContext, type Step } from './context.ts';
import { endRun } from './records.ts';

// What the export container found in the session checkout. Only a stop halts the export, so a
// caller that can live without the patch decides for itself what a failure costs.
type PatchExport =
  { kind: 'patch'; patch: string } | { kind: 'nothing-changed' } | { kind: 'export-failed' };

// A blank export is the session's failure, which the next session retries, not the run's, so it is
// a result of its own, and no patch text can be mistaken for it.
type StagedPatch = Exclude<PatchExport, { kind: 'export-failed' }>;

// The export runs `git add -A` in its own container, so host git never runs in the session
// checkout.
const exportSessionPatch = async ({
  ctx,
  prepared,
}: {
  ctx: RunContext;
  prepared: Prepared;
}): Promise<Step<PatchExport>> => {
  const exported = await settle({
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
    return endRun({ ctx, message: RUN_FAILURES.stoppedByOperator });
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
  prepared,
  patch,
}: {
  ctx: RunContext;
  prepared: Prepared;
  patch: string;
}): Promise<Step<string>> => {
  const named = await settle({
    ctx,
    what: 'patch paths',
    action: () => ctx.ports.git.exportPatchPaths({ patch }),
  });

  if (!named.ok) {
    return endRun({ ctx, message: RUN_FAILURES.publishFailed });
  }

  if (touchesGithubDir({ paths: named.value })) {
    ctx.runLog.write('Refused: the patch names a path under .github/');

    return endRun({ ctx, message: RUN_FAILURES.githubDirChanged });
  }

  if (touchesProtectedPath({ paths: named.value, protectedPaths: prepared.protectedPaths })) {
    ctx.runLog.write('Refused: the patch names a protected path');

    return endRun({ ctx, message: RUN_FAILURES.protectedPathChanged });
  }

  return proceed(patch);
};

// The session's patch, past gate one, for the checks and the publish; a blank export comes back
// as `nothing-changed`. A failed export ends the run.
export const stagePatch = async ({
  ctx,
  prepared,
}: {
  ctx: RunContext;
  prepared: Prepared;
}): Promise<Step<StagedPatch>> => {
  const exported = await exportSessionPatch({ ctx, prepared });

  if (!exported.ok) {
    return exported;
  }

  if (exported.value.kind === 'export-failed') {
    return endRun({ ctx, message: RUN_FAILURES.publishFailed });
  }

  if (exported.value.kind === 'nothing-changed') {
    return proceed({ kind: 'nothing-changed' });
  }

  const gated = await gatePatch({ ctx, prepared, patch: exported.value.patch });

  return gated.ok ? proceed({ kind: 'patch', patch: gated.value }) : gated;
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

  return gatePatch({ ctx, prepared, patch: exported.value.patch });
};
