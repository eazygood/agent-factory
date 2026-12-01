import type { TicketStage } from '@agent-factory/contracts';

import styles from './StagePill.module.css';

const STAGE_LABELS = {
  queued: 'Queued',
  in_progress: 'In progress',
  done: 'Done',
  failed: 'Failed',
} satisfies Record<TicketStage, string>;

export const StagePill = ({ stage }: { stage: TicketStage }) => (
  <span className={styles.pill} data-stage={stage}>
    {STAGE_LABELS[stage]}
  </span>
);
