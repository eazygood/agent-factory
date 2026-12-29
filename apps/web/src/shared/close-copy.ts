import type { CloseReason } from '@agent-factory/contracts';

export const closeCopy = {
  close: 'Close',
  legend: 'Why is this ticket being closed?',
  confirm: 'Close ticket',
  cancel: 'Cancel',
  closing: 'Closing…',
};

export const closeReasonLabels: Record<CloseReason, string> = {
  solved_elsewhere: 'Solved outside the factory',
  not_needed: 'No longer needed',
  duplicate: 'Duplicate of another issue',
  not_suitable: 'Not suitable for the factory',
};
