import type { ModelUsage } from './model-usage.ts';

// Why the proxy turned a call away: the session's allowance was spent, or the call named a model
// with no price. The first refusal of a session is the one reported.
export type SessionRefusal = 'allowance_spent' | 'unpriced_model';

export type SessionClosed = { usage: ModelUsage; refusal: SessionRefusal | null };
