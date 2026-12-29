import type { CloseReason } from '@agent-factory/contracts';

// Fixed text per reason: the timeline never carries anything a client can influence.
export const CLOSE_MESSAGE_BY_REASON: Record<CloseReason, string> = {
  solved_elsewhere: 'Closed from the dashboard: solved outside the factory',
  not_needed: 'Closed from the dashboard: no longer needed',
  duplicate: 'Closed from the dashboard: duplicate of another issue',
  not_suitable: 'Closed from the dashboard: not suitable for the factory',
};

export type CloseRefusal = 'not_failed';

export type CloseResult = { closed: true } | { closed: false; refusal: CloseRefusal };
