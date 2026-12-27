import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { Ticket } from '../../../entities/ticket.ts';
import { proceed, settle, type RunContext, type Step } from './context.ts';
import { couldNotClone, endRun } from './records.ts';
import { repoSlug } from './repo-address.ts';
import * as ticketManager from '../../ticket-manager.ts';

// The ticket was stored when the issue was labelled, and the issue may have been edited or closed
// since. The agent and the pull request work from the issue as GitHub has it now. GitHub's answer
// carries no labels, so the snapshot leaves them as stored, not as the claim read them.
export const refreshIssue = async ({
  ctx,
  token,
}: {
  ctx: RunContext;
  token: string;
}): Promise<Step<Ticket>> => {
  const { ticket } = ctx.claim;
  const fetched = await settle({
    ctx,
    what: 'issue fetch',
    action: () =>
      ctx.ports.github.fetchIssue({
        token,
        repo: repoSlug({ ctx }),
        number: ticket.issueNumber,
        ...ctx.limits,
      }),
  });

  if (!fetched.ok) {
    return couldNotClone({ ctx });
  }

  const { title, body, state } = fetched.value;

  if (state === 'closed') {
    // A missed webhook: remember the close, so the failure below ends the ticket in closed.
    await ticketManager.updateOneIssueClosed({
      db: ctx.db,
      ticketId: ticket.id,
      issueClosed: true,
    });

    return endRun({ ctx, message: RUN_FAILURES.issueClosed });
  }

  await ticketManager.updateOne({
    db: ctx.db,
    ticketId: ticket.id,
    snapshot: { title, body },
  });

  return proceed({ ...ticket, title, body });
};
