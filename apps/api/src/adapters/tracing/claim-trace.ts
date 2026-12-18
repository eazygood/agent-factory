import {
  ROOT_CONTEXT,
  TraceFlags,
  trace,
  type Attributes,
  type Context,
  type Span,
  type Tracer,
} from '@opentelemetry/api';

import {
  TRACING_FAILED,
  guardedClaimTrace,
  type ClaimFacts,
  type ClaimOutcome,
  type ClaimTrace,
} from '../../entities/run-tracing.ts';
import type { Logger } from '../../types.ts';
import {
  FAILURE_CAUSES,
  checkAttributes,
  claimAttributes,
  claimEndAttributes,
  errorAttributes,
  modelCallAttributes,
  publishAttributes,
  sessionAttributes,
  sessionEndAttributes,
  sessionUsageAttributes,
  traceGroupAttributes,
} from './trace-attributes.ts';

// A predetermined trace id needs a parent span id, which need not exist; every claim of a run
// hangs off this one, so a requeued run's claims are siblings:
// https://langfuse.com/docs/observability/features/trace-ids-and-distributed-tracing
const REMOTE_ROOT_SPAN_ID = '0123456789abcdef';

const SPAN_NAMES = {
  claim: 'claim',
  session: 'session',
  modelCall: 'model call',
  check: 'check',
  publish: 'publish',
} as const;

type OpenSpan = { span: Span; context: Context };

const remoteRootOf = ({ traceId }: { traceId: string }): Context =>
  trace.setSpanContext(ROOT_CONTEXT, {
    traceId,
    spanId: REMOTE_ROOT_SPAN_ID,
    traceFlags: TraceFlags.SAMPLED,
    isRemote: true,
  });

// Two spans stay open, the claim and the current session; everything else is recorded after
// the fact with its own start and end time.
export const createClaimTrace = ({
  tracer,
  claim,
  runLogUrl,
  logger,
}: {
  tracer: Tracer;
  claim: ClaimFacts;
  runLogUrl: string;
  logger: Logger;
}): ClaimTrace => {
  const traceGroup = traceGroupAttributes({ claim, runLogUrl });
  const openSpan = ({ name, parent }: { name: string; parent: Context }): OpenSpan => {
    const span = tracer.startSpan(name, { attributes: traceGroup }, parent);

    return { span, context: trace.setSpan(parent, span) };
  };
  const claimSpan = openSpan({ name: SPAN_NAMES.claim, parent: remoteRootOf(claim) });
  let session: OpenSpan | null = null;

  claimSpan.span.setAttributes(claimAttributes({ claim }));

  const recordFinished = ({
    name,
    startedAt,
    endedAt,
    attributes,
    parent,
  }: {
    name: string;
    startedAt: Date;
    endedAt: Date;
    attributes: Attributes;
    parent: Context;
  }): void => {
    const span = tracer.startSpan(name, { attributes: traceGroup, startTime: startedAt }, parent);

    span.setAttributes(attributes);
    span.end(endedAt);
  };
  const innermost = (): Context => session?.context ?? claimSpan.context;
  // Forgotten before it is ended, so a throw from ending it cannot leave it open for the next one.
  const closeSession = (): void => {
    const closing = session;

    session = null;
    closing?.span.end();
  };

  // Kept apart from `end` so the claim span still ends, and is exported, if this throws. A lost
  // lease is marked on the session still open, the one it cut short, and on the claim.
  const recordClaimOutcome = ({ outcome }: { outcome: ClaimOutcome }): void => {
    const leaseLost =
      outcome.status === 'lease_lost' ? errorAttributes({ cause: FAILURE_CAUSES.leaseLost }) : {};

    try {
      session?.span.setAttributes(leaseLost);
      closeSession();
    } finally {
      claimSpan.span.setAttributes({ ...claimEndAttributes({ outcome }), ...leaseLost });
    }
  };

  const claimTrace: ClaimTrace = {
    startSession: ({ sessionNumber, kind }) => {
      closeSession();
      session = openSpan({ name: SPAN_NAMES.session, parent: claimSpan.context });
      session.span.setAttributes(sessionAttributes({ sessionNumber, kind }));
    },
    recordModelCall: (call) =>
      recordFinished({
        name: SPAN_NAMES.modelCall,
        startedAt: call.startedAt,
        endedAt: call.endedAt,
        attributes: modelCallAttributes({ call }),
        parent: innermost(),
      }),
    recordSessionUsage: ({ usage }) => {
      session?.span.setAttributes(sessionUsageAttributes({ usage }));
    },
    endSession: ({ failure }) => {
      if (failure !== null) {
        session?.span.setAttributes(sessionEndAttributes({ failure }));
      }

      closeSession();
    },
    recordCheck: (check) =>
      recordFinished({
        name: SPAN_NAMES.check,
        startedAt: check.startedAt,
        endedAt: check.endedAt,
        attributes: checkAttributes({ check }),
        parent: innermost(),
      }),
    recordPublish: ({ startedAt, endedAt, status }) =>
      recordFinished({
        name: SPAN_NAMES.publish,
        startedAt,
        endedAt,
        attributes: publishAttributes({ status }),
        parent: claimSpan.context,
      }),
    end: (outcome) => {
      try {
        recordClaimOutcome({ outcome });
      } finally {
        claimSpan.span.end();
      }
    },
  };

  return guardedClaimTrace({
    trace: claimTrace,
    onError: () => logger.warn({ runId: claim.runId }, TRACING_FAILED),
  });
};
