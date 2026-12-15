import type { RunSummary, RunUsage } from '@agent-factory/contracts';

import { usageCopy } from '../../shared/usage-copy.ts';
import { formatTokens, formatUsd } from '../../shared/usage-format.ts';
import styles from './AttemptList.module.css';

const { attempts } = usageCopy;
const RUN_COLUMN_COUNT = 1;
const USAGE_COLUMN_COUNT = attempts.columns.length - RUN_COLUMN_COUNT;

const callsText = ({ usage }: { usage: RunUsage }) =>
  usage.unknownCalls > 0
    ? attempts.callsWithUnknown({
        modelCalls: usage.modelCalls,
        unknownCalls: usage.unknownCalls,
      })
    : String(usage.modelCalls);

const AttemptCells = ({ usage }: { usage: RunUsage }) => (
  <>
    <td>{formatTokens({ tokens: usage.inputTokens })}</td>
    <td>{formatTokens({ tokens: usage.outputTokens })}</td>
    <td>{formatTokens({ tokens: usage.cacheWrite5mTokens + usage.cacheWrite1hTokens })}</td>
    <td>{formatTokens({ tokens: usage.cacheReadTokens })}</td>
    <td>{callsText({ usage })}</td>
    <td className={styles.models}>
      {usage.models.length > 0 ? usage.models.join(usageCopy.modelSeparator) : usageCopy.none}
    </td>
    <td>{usage.costUsd === null ? usageCopy.costUnknown : formatUsd({ usd: usage.costUsd })}</td>
    <td>{usageCopy.billing[usage.billing]}</td>
    <td>{usageCopy.state[usage.state]}</td>
  </>
);

export const AttemptRow = ({ run }: { run: RunSummary }) => (
  <tr>
    <th scope="row">{attempts.run({ id: run.id })}</th>
    {run.usage === null ? (
      <td colSpan={USAGE_COLUMN_COUNT} className={styles.noUsage}>
        {usageCopy.noUsage}
      </td>
    ) : (
      <AttemptCells usage={run.usage} />
    )}
  </tr>
);
