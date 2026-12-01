import { AGENT_REPORTED_SOURCE, type TimelineEvent } from '@agent-factory/contracts';

export const isAgentReported = ({ payload }: { payload: TimelineEvent['payload'] }): boolean =>
  payload?.source === AGENT_REPORTED_SOURCE;
