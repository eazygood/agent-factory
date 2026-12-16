import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { CheckoutKind } from '../../../entities/workspace-port.ts';
import { attempt, halted, proceed, type Prepared, type RunContext, type Step } from './context.ts';
import { failRun } from './records.ts';

// Both checkouts are emptied and cloned afresh from the host-only base clone, so host git never
// runs in a directory a container has written to, and nothing a session or a check left behind
// (build output, a planted hook) reaches the next one.
const freshCheckout = async ({
  ctx,
  prepared,
  checkout,
  dir,
}: {
  ctx: RunContext;
  prepared: Prepared;
  checkout: CheckoutKind;
  dir: string;
}): Promise<void> => {
  const { workspace, git } = ctx.ports;

  await workspace.resetCheckout({
    runId: ctx.claim.run.id,
    claimNumber: ctx.claim.run.claimCount,
    checkout,
  });
  await git.cloneLocal({
    sourceDir: prepared.baseClonePath,
    dir,
    commit: prepared.baseCommit,
    ...ctx.limits,
  });
};

// failRun turns an aborted signal into the operator's stop.
const couldNotPrepare = async ({ ctx }: { ctx: RunContext }) =>
  halted({ run: await failRun({ ctx, message: RUN_FAILURES.cloneFailed }) });

// Base plus the latest patch a session produced, and nothing else from earlier sessions.
export const prepareSessionCheckout = async ({
  ctx,
  prepared,
  previousPatch,
}: {
  ctx: RunContext;
  prepared: Prepared;
  previousPatch: string | null;
}): Promise<Step<'ready'>> => {
  const dir = prepared.sessionCheckoutPath;
  const ready = await attempt({
    ctx,
    what: 'session checkout',
    action: async () => {
      await freshCheckout({ ctx, prepared, checkout: 'session', dir });

      if (previousPatch !== null) {
        await ctx.ports.git.applyPatch({ dir, patch: previousPatch, ...ctx.limits });
      }
    },
  });

  return ready.ok ? proceed('ready') : couldNotPrepare({ ctx });
};

// Base plus exactly the exported patch, so the checks test what would be published. Resolves with
// the tree the patch makes, which names the tested code.
export const prepareCheckCheckout = async ({
  ctx,
  prepared,
  patch,
}: {
  ctx: RunContext;
  prepared: Prepared;
  patch: string;
}): Promise<Step<string>> => {
  const dir = prepared.checkCheckoutPath;
  const tree = await attempt({
    ctx,
    what: 'check checkout',
    action: async () => {
      await freshCheckout({ ctx, prepared, checkout: 'check', dir });

      return ctx.ports.git.applyPatch({ dir, patch, ...ctx.limits });
    },
  });

  return tree.ok ? proceed(tree.value) : couldNotPrepare({ ctx });
};
