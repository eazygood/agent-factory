import type { TicketStage } from '@agent-factory/contracts';

import styles from './StagePill.module.css';
import { STAGE_LABELS } from './stage-labels.ts';

export const StagePill = ({ stage }: { stage: TicketStage }) => (
  <span className={styles.pill} data-stage={stage}>
    {STAGE_LABELS[stage]}
  </span>
);
