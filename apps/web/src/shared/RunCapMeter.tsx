import type { RunSummary } from '@agent-factory/contracts';

import { LimitBar } from './LimitBar.tsx';
import styles from './RunCapMeter.module.css';
import { budgetLevel, usedFraction } from './budget-level.ts';
import { runCapCopy } from './run-cap-copy.ts';
import { usageCopy } from './usage-copy.ts';
import { formatUsd } from './usage-format.ts';

// It reads the run's own usage, not the ticket total, so a retry starts the bar over.
export const RunCapMeter = ({ run }: { run: RunSummary | null }) => {
  const capUsd = run?.runCapUsd ?? null;

  if (!run?.usage || capUsd === null) {
    return null;
  }

  const cap = formatUsd({ usd: capUsd });
  const { costUsd, state } = run.usage;

  // An unknown cost is not $0, so it gets no bar: an empty one would read as free.
  if (costUsd === null) {
    return (
      <span className={styles.meter}>
        {runCapCopy.thisRun({ cost: usageCopy.costUnknown, cap })}
      </span>
    );
  }

  const cost = formatUsd({ usd: costUsd });

  return (
    <span className={styles.meter}>
      {runCapCopy.thisRun({
        cost: state === 'at_least' ? `${usageCopy.atLeast} ${cost}` : cost,
        cap,
      })}
      <LimitBar
        label={runCapCopy.barLabel}
        fraction={usedFraction({ spentUsd: costUsd, limitUsd: capUsd })}
        level={budgetLevel({ spentUsd: costUsd, limitUsd: capUsd })}
      />
    </span>
  );
};
