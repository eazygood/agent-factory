import { HOST_REFUSED_MESSAGE } from '../../../entities/network-request.ts';
import { reportError, type RunContext } from './context.ts';
import { recordEventWhileOwned } from './records.ts';
import * as networkRequestManager from '../../network-request-manager.ts';

const record = async ({ ctx, host }: { ctx: RunContext; host: string }): Promise<void> => {
  const request = await networkRequestManager.recordRefusal({
    db: ctx.db,
    runId: ctx.claim.run.id,
    ticketId: ctx.claim.ticket.id,
    host,
  });

  if (!request) {
    return;
  }

  await recordEventWhileOwned({
    ctx,
    type: 'host_refused',
    message: HOST_REFUSED_MESSAGE,
    payload: { requestId: request.id },
  });
};

// Refusals are recorded one at a time, so an agent that sends many cannot drain the pool, and
// `settled` lets the claim wait for the last one.
export const refusalRecorder = ({ ctx }: { ctx: RunContext }) => {
  let queue = Promise.resolve();

  return {
    onRefusedHost: ({ host }: { host: string }): void => {
      // The host is the agent's choice, so it goes to the redacted log and never the timeline.
      ctx.runLog.write(`Refused a request to ${host}`);
      queue = queue
        .then(() => record({ ctx, host }))
        .catch((error: unknown) => reportError({ ctx, what: 'refused host', error }));
    },
    settled: (): Promise<void> => queue,
  };
};
