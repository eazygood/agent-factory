import type { CallUsage, ModelUsage } from '../../entities/model-usage.ts';

// `usage` is the session's totals with `call` already added. A call whose usage could not be read,
// or a cost that is unknown, spends the allowance: the proxy cannot tell how much is left, and a
// session it cannot meter must not go on unmetered.
export const isAllowanceSpent = ({
  usage,
  call,
  allowanceUsd,
}: {
  usage: ModelUsage;
  call: CallUsage | null;
  allowanceUsd: number;
}): boolean => call === null || usage.costUsd === null || usage.costUsd >= allowanceUsd;
