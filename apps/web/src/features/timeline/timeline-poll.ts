import type { TicketStage } from '@agent-factory/contracts';

import { TIMELINE_POLL_INTERVAL_MS } from '../../api/poll-intervals.ts';

const FINISHED_STAGES: TicketStage[] = ['done', 'failed'];

// An unknown stage means the first load has not landed yet, so keep polling.
export const timelinePollInterval = ({ stage }: { stage: TicketStage | undefined }) =>
  stage !== undefined && FINISHED_STAGES.includes(stage) ? false : TIMELINE_POLL_INTERVAL_MS;
