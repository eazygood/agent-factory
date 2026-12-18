import type { Attributes } from '@opentelemetry/api';

import type { ModelUsage } from '../../entities/model-usage.ts';
import type { RunFailureText } from '../../entities/run-failures.ts';
import type {
  ClaimFacts,
  ClaimOutcome,
  ClaimTrace,
  MeteredCall,
  TracedCheck,
} from '../../entities/run-tracing.ts';

// Langfuse's OTel property mapping: https://langfuse.com/integrations/native/opentelemetry
const TRACE_NAME_KEY = 'langfuse.trace.name';
// Langfuse calls it a session; here it is the trace group, so "session" keeps one meaning.
const TRACE_GROUP_KEY = 'langfuse.session.id';
const TRACE_METADATA_PREFIX = 'langfuse.trace.metadata.';
const OBSERVATION_TYPE_KEY = 'langfuse.observation.type';
const OBSERVATION_METADATA_PREFIX = 'langfuse.observation.metadata.';
const MODEL_NAME_KEY = 'langfuse.observation.model.name';
const USAGE_DETAILS_KEY = 'langfuse.observation.usage_details';
const COST_DETAILS_KEY = 'langfuse.observation.cost_details';
const LEVEL_KEY = 'langfuse.observation.level';
const STATUS_MESSAGE_KEY = 'langfuse.observation.status_message';
// Langfuse v4 lists a trace by its root observation, and marks one only by this attribute; the
// claim's parent is a made-up remote span, so without it no observation is the root.
const IS_APP_ROOT_KEY = 'langfuse.internal.is_app_root';

const TRACE_NAME = 'run';
const GENERATION_TYPE = 'generation';
const ERROR_LEVEL = 'ERROR';
const UNKNOWN = 'unknown';

// Fixed causes only: a status message is shown and filtered on, so it never carries failure text.
export const FAILURE_CAUSES = {
  checkFailed: 'check_failed',
  sessionFailed: 'session_failed',
  leaseLost: 'lease_lost',
} as const;

type FailureCause = (typeof FAILURE_CAUSES)[keyof typeof FAILURE_CAUSES];

const traceMetadata = (key: string): string => `${TRACE_METADATA_PREFIX}${key}`;
const metadata = (key: string): string => `${OBSERVATION_METADATA_PREFIX}${key}`;

// Langfuse v4 reads trace-level attributes from each span, so every span carries these:
// https://langfuse.com/integrations/native/opentelemetry/migration-to-v4
export const traceGroupAttributes = ({
  claim,
  runLogUrl,
}: {
  claim: ClaimFacts;
  runLogUrl: string;
}): Attributes => ({
  [TRACE_NAME_KEY]: TRACE_NAME,
  [TRACE_GROUP_KEY]: `${claim.repoOwner}/${claim.repoName}#${claim.issueNumber}`,
  [traceMetadata('runId')]: claim.runId,
  [traceMetadata('ticketId')]: claim.ticketId,
  [traceMetadata('issueNumber')]: claim.issueNumber,
  [traceMetadata('runLogUrl')]: runLogUrl,
});

export const errorAttributes = ({ cause }: { cause: FailureCause }): Attributes => ({
  [LEVEL_KEY]: ERROR_LEVEL,
  [STATUS_MESSAGE_KEY]: cause,
});

export const claimAttributes = ({ claim }: { claim: ClaimFacts }): Attributes => ({
  [IS_APP_ROOT_KEY]: true,
  [metadata('claimNumber')]: claim.claimNumber,
  [metadata('workerId')]: claim.workerId,
});

// The run's total goes in metadata only, so Langfuse does not count its calls' costs twice. It
// is complete only when the run's usage is exact.
export const claimEndAttributes = ({ outcome }: { outcome: ClaimOutcome }): Attributes => {
  const attributes: Attributes = {
    [metadata('status')]: outcome.status,
    [traceMetadata('costIncomplete')]: outcome.usageState !== 'exact',
  };

  if (outcome.usageState !== null) {
    attributes[metadata('usageState')] = outcome.usageState;
  }

  if (outcome.usage !== null && outcome.usage.costUsd !== null) {
    attributes[traceMetadata('costUsd')] = outcome.usage.costUsd;
  }

  if (outcome.pullRequest !== null) {
    attributes[metadata('pullRequestNumber')] = outcome.pullRequest.number;
    attributes[metadata('pullRequestUrl')] = outcome.pullRequest.url;
  }

  return attributes;
};

export const sessionAttributes = ({
  sessionNumber,
  kind,
}: Parameters<ClaimTrace['startSession']>[0]): Attributes => ({
  [metadata('sessionNumber')]: sessionNumber,
  [metadata('kind')]: kind,
});

export const sessionEndAttributes = ({ failure }: { failure: RunFailureText }): Attributes => ({
  ...errorAttributes({ cause: FAILURE_CAUSES.sessionFailed }),
  [metadata('failure')]: failure,
});

// A session's usage is lost when its final totals could not be read: what was received is a floor.
export const sessionUsageAttributes = ({ usage }: { usage: ModelUsage | null }): Attributes => {
  if (usage === null) {
    return { [metadata('costIncomplete')]: true };
  }

  const attributes: Attributes = {
    [metadata('modelCalls')]: usage.modelCalls,
    [metadata('unknownCalls')]: usage.unknownCalls,
    [metadata('costIncomplete')]: usage.unknownCalls > 0 || usage.costUsd === null,
  };

  if (usage.costUsd !== null) {
    attributes[metadata('costUsd')] = usage.costUsd;
  }

  return attributes;
};

// An unpriced call carries no model name: given one with usage, Langfuse would price the call
// from its own table, and the trace would show a cost the dashboard calls unknown.
export const modelCallAttributes = ({ call }: { call: MeteredCall }): Attributes => {
  const attributes: Attributes = { [OBSERVATION_TYPE_KEY]: GENERATION_TYPE };

  if (call.model !== null) {
    attributes[metadata('model')] = call.model;
  }

  if (call.tokens === null) {
    attributes[metadata('usage')] = UNKNOWN;
  } else {
    attributes[USAGE_DETAILS_KEY] = JSON.stringify({
      input: call.tokens.inputTokens,
      output: call.tokens.outputTokens,
      cache_creation_5m_input_tokens: call.tokens.cacheWrite5mTokens,
      cache_creation_1h_input_tokens: call.tokens.cacheWrite1hTokens,
      cache_read_input_tokens: call.tokens.cacheReadTokens,
    });
  }

  if (call.costUsd === null || call.model === null) {
    attributes[metadata('cost')] = UNKNOWN;

    return attributes;
  }

  attributes[MODEL_NAME_KEY] = call.model;
  attributes[COST_DETAILS_KEY] = JSON.stringify({ total: call.costUsd });

  return attributes;
};

export const checkAttributes = ({ check }: { check: TracedCheck }): Attributes => {
  const attributes: Attributes = {
    [metadata('name')]: check.name,
    [metadata('outcome')]: check.outcome,
    [metadata('timedOut')]: check.timedOut,
  };

  if (check.exitCode !== null) {
    attributes[metadata('exitCode')] = check.exitCode;
  }

  if (check.outcome === 'failed') {
    Object.assign(attributes, errorAttributes({ cause: FAILURE_CAUSES.checkFailed }));
  }

  return attributes;
};

export const publishAttributes = ({
  status,
}: Pick<Parameters<ClaimTrace['recordPublish']>[0], 'status'>): Attributes => ({
  [metadata('status')]: status,
});
