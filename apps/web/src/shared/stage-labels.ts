import type { TicketStage } from '@agent-factory/contracts';

export const STAGE_LABELS = {
  queued: 'Queued',
  in_progress: 'In progress',
  review: 'Review',
  done: 'Done',
  failed: 'Failed',
  closed: 'Closed',
} satisfies Record<TicketStage, string>;
