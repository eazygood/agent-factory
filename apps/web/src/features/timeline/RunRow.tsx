import type { Currency, RunSummary, RunUsage } from '@agent-factory/contracts';

import { usageCopy } from '../../shared/usage-copy.ts';
import { formatTokens, formatMoney } from '../../shared/usage-format.ts';
import styles from './RunList.module.css';

const { runs: copy } = usageCopy;
const RUN_COLUMN_COUNT = 1;
const USAGE_COLUMN_COUNT = copy.columns.length - RUN_COLUMN_COUNT;

const callsText = ({ usage }: { usage: RunUsage }) =>
  usage.unknownCalls > 0
    ? copy.callsWithUnknown({
        modelCalls: usage.modelCalls,
        unknownCalls: usage.unknownCalls,
      })
    : String(usage.modelCalls);

const UsageCells = ({ usage, currency }: { usage: RunUsage; currency: Currency }) => (
  <>
    <td>{formatTokens({ tokens: usage.inputTokens })}</td>
    <td>{formatTokens({ tokens: usage.outputTokens })}</td>
    <td>{formatTokens({ tokens: usage.cacheWrite5mTokens + usage.cacheWrite1hTokens })}</td>
    <td>{formatTokens({ tokens: usage.cacheReadTokens })}</td>
    <td>{callsText({ usage })}</td>
    <td className={styles.models}>
      {usage.models.length > 0 ? usage.models.join(usageCopy.modelSeparator) : usageCopy.none}
    </td>
    <td>
      {usage.cost === null ? usageCopy.costUnknown : formatMoney({ amount: usage.cost, currency })}
    </td>
    <td>{usageCopy.billing[usage.billing]}</td>
    <td>{usageCopy.state[usage.state]}</td>
  </>
);

export const RunRow = ({ run }: { run: RunSummary }) => (
  <tr>
    <th scope="row">{copy.run({ id: run.id })}</th>
    {run.usage === null ? (
      <td colSpan={USAGE_COLUMN_COUNT} className={styles.noUsage}>
        {usageCopy.noUsage}
      </td>
    ) : (
      <UsageCells usage={run.usage} currency={run.currency} />
    )}
  </tr>
);
