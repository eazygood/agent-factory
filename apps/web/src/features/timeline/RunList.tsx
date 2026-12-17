import type { RunSummary } from '@agent-factory/contracts';

import { usageCopy } from '../../shared/usage-copy.ts';
import styles from './RunList.module.css';
import { RunRow } from './RunRow.tsx';

const { runs: copy } = usageCopy;

// The API sends the runs newest first, so the order is kept as it comes.
export const RunList = ({ runs }: { runs: RunSummary[] }) => (
  <section className={styles.runs}>
    <h2 className={styles.title}>{copy.title}</h2>
    {runs.length === 0 ? (
      <p className={styles.empty}>{copy.empty}</p>
    ) : (
      <div className={styles.wrapper}>
        <table aria-label={copy.title} className={styles.table}>
          <thead>
            <tr>
              {copy.columns.map((label) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => (
              <RunRow key={run.id} run={run} />
            ))}
          </tbody>
        </table>
      </div>
    )}
  </section>
);
