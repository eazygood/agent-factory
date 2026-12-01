import type { RunSummary } from '@agent-factory/contracts';

import { AgentChip } from './AgentChip.tsx';
import { SimulatedBadge } from './SimulatedBadge.tsx';

export const RunBadge = ({ run }: { run: RunSummary }) => {
  if (run.simulated) {
    return <SimulatedBadge />;
  }

  return run.agent ? <AgentChip name={run.agent} /> : null;
};
