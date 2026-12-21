import type { RunSummary } from '@agent-factory/contracts';

import { LimitBar } from './LimitBar.tsx';
import styles from './RunCapMeter.module.css';
import { budgetLevel, usedFraction } from './budget-level.ts';
import { runCapCopy } from './run-cap-copy.ts';
import { usageCopy } from './usage-copy.ts';
import { formatMoney } from './usage-format.ts';

// It reads the run's own usage, not the ticket total, so a retry starts the bar over.
export const RunCapMeter = ({ run }: { run: RunSummary | null }) => {
  const cap = run?.runCap ?? null;

  if (!run?.usage || cap === null) {
    return null;
  }

  const { currency } = run;
  const capText = formatMoney({ amount: cap, currency });
  const { cost, state } = run.usage;

  // An unknown cost is not $0, so it gets no bar: an empty one would read as free.
  if (cost === null) {
    return (
      <span className={styles.meter}>
        {runCapCopy.thisRun({ cost: usageCopy.costUnknown, cap: capText })}
      </span>
    );
  }

  const costText = formatMoney({ amount: cost, currency });

  return (
    <span className={styles.meter}>
      {runCapCopy.thisRun({
        cost: state === 'at_least' ? `${usageCopy.atLeast} ${costText}` : costText,
        cap: capText,
      })}
      <LimitBar
        label={runCapCopy.barLabel}
        fraction={usedFraction({ spent: cost, limit: cap })}
        level={budgetLevel({ spent: cost, limit: cap })}
      />
    </span>
  );
};
