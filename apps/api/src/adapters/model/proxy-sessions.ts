import { randomBytes, timingSafeEqual } from 'node:crypto';

import {
  addCall,
  type CallUsage,
  type ModelUsage,
  EMPTY_USAGE,
} from '../../entities/model-usage.ts';
import type { SessionClosed, SessionRefusal } from '../../entities/model-session.ts';
import type { MeteredCall } from '../../entities/run-tracing.ts';
import type { Logger } from '../../types.ts';
import { isAllowanceSpent } from './proxy-allowance.ts';
import { STAND_IN_BYTES } from './proxy-constants.ts';
import { meteredCall } from './proxy-metered-call.ts';

type Session = {
  standIn: string;
  allowanceUsd: number;
  // Set once a call's cost reaches the allowance or could not be read, and never cleared.
  spent: boolean;
  // The first reason the proxy turned a call away; null while it has turned none.
  refusal: SessionRefusal | null;
  onUsage: (usage: ModelUsage) => void;
  onCall: (call: MeteredCall) => void;
  usage: ModelUsage;
  inFlight: number;
  idleWaiters: (() => void)[];
  closing: Promise<SessionClosed> | null;
};

export const createProxySessions = ({ logger }: { logger: Logger }) => {
  const sessions = new Map<number, Session>();
  const standIns = new Map<string, number>();

  const open = ({
    runId,
    allowanceUsd,
    onUsage,
    onCall,
  }: {
    runId: number;
    allowanceUsd: number;
    onUsage: (usage: ModelUsage) => void;
    onCall: (call: MeteredCall) => void;
  }): string => {
    if (sessions.has(runId)) {
      throw new Error(`A session for run ${runId} is already open`);
    }

    const standIn = randomBytes(STAND_IN_BYTES).toString('base64url');

    sessions.set(runId, {
      standIn,
      allowanceUsd,
      spent: allowanceUsd <= 0,
      refusal: null,
      onUsage,
      onCall,
      usage: EMPTY_USAGE,
      inFlight: 0,
      idleWaiters: [],
      closing: null,
    });
    standIns.set(standIn, runId);

    return standIn;
  };

  // Every stand-in is compared, with no early exit, so the time taken does not say how close a
  // guess came.
  const authenticate = ({ presented }: { presented: string }): number | null => {
    const candidate = Buffer.from(presented);
    let matched: number | null = null;

    for (const [standIn, runId] of standIns) {
      const known = Buffer.from(standIn);

      if (known.length === candidate.length && timingSafeEqual(known, candidate)) {
        matched = runId;
      }
    }

    return matched;
  };

  const begin = ({ runId }: { runId: number }): void => {
    const session = sessions.get(runId);

    if (session !== undefined) {
      session.inFlight += 1;
    }
  };

  const end = ({ runId }: { runId: number }): void => {
    const session = sessions.get(runId);

    if (session === undefined) {
      return;
    }

    session.inFlight -= 1;

    if (session.inFlight > 0) {
      return;
    }

    for (const wake of session.idleWaiters.splice(0)) {
      wake();
    }
  };

  // `startedAt` is when the proxy began forwarding the call. The end is taken before either
  // callback runs, so a slow one cannot stretch the call.
  const record = ({
    runId,
    call,
    startedAt,
  }: {
    runId: number;
    call: CallUsage | null;
    startedAt: Date;
  }): void => {
    const session = sessions.get(runId);

    if (session === undefined) {
      return;
    }

    const endedAt = new Date();

    session.usage = addCall({ usage: session.usage, call });
    session.spent ||= isAllowanceSpent({
      usage: session.usage,
      call,
      allowanceUsd: session.allowanceUsd,
    });

    try {
      session.onUsage(session.usage);
    } catch {
      // The error text could carry anything the sink saw, so only the fact is logged.
      logger.warn({ runId }, 'model proxy usage callback threw');
    }

    try {
      session.onCall(meteredCall({ call, startedAt, endedAt }));
    } catch {
      logger.warn({ runId }, 'model proxy call callback threw');
    }
  };

  const drain = async ({ runId, session }: { runId: number; session: Session }) => {
    if (session.inFlight > 0) {
      await new Promise<void>((resolve) => session.idleWaiters.push(resolve));
    }

    sessions.delete(runId);

    return { usage: session.usage, refusal: session.refusal };
  };

  // Zero once spent, and for a session that is gone: a call it cannot meter is not sent.
  const remainingUsdFor = ({ runId }: { runId: number }): number => {
    const session = sessions.get(runId);

    return session === undefined || session.spent
      ? 0
      : Math.max(session.allowanceUsd - (session.usage.costUsd ?? session.allowanceUsd), 0);
  };

  const markRefused = ({ runId, refusal }: { runId: number; refusal: SessionRefusal }): void => {
    const session = sessions.get(runId);

    if (session !== undefined) {
      session.refusal ??= refusal;
    }
  };

  // The stand-in goes first, so nothing new starts while the calls already running finish.
  const close = async ({ runId }: { runId: number }): Promise<SessionClosed> => {
    const session = sessions.get(runId);

    if (session === undefined) {
      throw new Error(`No open session for run ${runId}`);
    }

    if (session.closing === null) {
      standIns.delete(session.standIn);
      session.closing = drain({ runId, session });
    }

    return await session.closing;
  };

  const closeAll = async (): Promise<void> => {
    await Promise.all([...sessions.keys()].map((runId) => close({ runId })));
  };

  return { open, authenticate, begin, end, record, remainingUsdFor, markRefused, close, closeAll };
};
