import type { ModelAccessPort } from '../../entities/run-ports.ts';
import type { ModelProxy } from './model-proxy.ts';

const MODEL_ENV_NAME = 'ANTHROPIC_MODEL';

// A thin mapping: a run that has a session open, or none to close, is the proxy's to refuse.
// The model pin is advisory; Claude Code can still pick another model for its side calls.
export const createModelAccess = ({
  proxy,
  agentModel,
}: {
  proxy: ModelProxy;
  agentModel: string | null;
}): ModelAccessPort => ({
  open: ({ runId, allowanceUsd, onUsage, onCall }) => {
    const session = proxy.openSession({ runId, allowanceUsd, onUsage, onCall });

    return {
      env: agentModel === null ? session.env : { ...session.env, [MODEL_ENV_NAME]: agentModel },
      billing: session.billing,
      secrets: [session.standIn],
    };
  },
  close: ({ runId }) => proxy.closeSession({ runId }),
});
