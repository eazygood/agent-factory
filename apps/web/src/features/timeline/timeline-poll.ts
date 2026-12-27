import type { TicketStage } from '@agent-factory/contracts';

import { TIMELINE_POLL_INTERVAL_MS } from '../../api/poll-intervals.ts';

const FINISHED_STAGES: TicketStage[] = ['done', 'failed', 'closed'];

// An unknown stage means no data has loaded yet, so keep polling. The caller stops polling for
// a ticket that does not exist.
export const timelinePollInterval = ({ stage }: { stage: TicketStage | undefined }) =>
  stage !== undefined && FINISHED_STAGES.includes(stage) ? false : TIMELINE_POLL_INTERVAL_MS;
