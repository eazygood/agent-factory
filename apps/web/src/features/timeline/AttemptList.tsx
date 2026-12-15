import type { RunSummary } from '@agent-factory/contracts';

import { usageCopy } from '../../shared/usage-copy.ts';
import styles from './AttemptList.module.css';
import { AttemptRow } from './AttemptRow.tsx';

const { attempts } = usageCopy;

// The API sends the runs newest first, so the order is kept as it comes.
export const AttemptList = ({ runs }: { runs: RunSummary[] }) => (
  <section className={styles.attempts}>
    <h2 className={styles.title}>{attempts.title}</h2>
    {runs.length === 0 ? (
      <p className={styles.empty}>{attempts.empty}</p>
    ) : (
      <div className={styles.wrapper}>
        <table aria-label={attempts.title} className={styles.table}>
          <thead>
            <tr>
              {attempts.columns.map((label) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => (
              <AttemptRow key={run.id} run={run} />
            ))}
          </tbody>
        </table>
      </div>
    )}
  </section>
);
