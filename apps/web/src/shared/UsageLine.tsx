import type { UsageTotal } from '@agent-factory/contracts';

import styles from './UsageLine.module.css';
import { usageCopy } from './usage-copy.ts';
import { formatTokens, formatMoney } from './usage-format.ts';

const atLeastOf = ({ text, atLeast }: { text: string; atLeast: boolean }) =>
  atLeast ? `${usageCopy.atLeast} ${text}` : text;

// The contract allows flag combinations the API never produces, so each flag is read on its own.
// An at-least total is missing usage, so its cost is a floor too; an unknown cost gets no ≥.
const summarise = ({ usage }: { usage: UsageTotal }) => {
  const { atLeast } = usage;
  const tokens = `${formatTokens({ tokens: usage.totalTokens })} ${usageCopy.tokens}`;
  const cost =
    usage.costUnknown || usage.cost === null
      ? usageCopy.costUnknown
      : atLeastOf({ text: formatMoney({ amount: usage.cost, currency: usage.currency }), atLeast });

  return [
    atLeastOf({ text: tokens, atLeast }),
    cost,
    ...(usage.live ? [usageCopy.running] : []),
  ].join(usageCopy.separator);
};

export const UsageLine = ({ usage }: { usage: UsageTotal }) => (
  <span className={styles.usage}>{summarise({ usage })}</span>
);
