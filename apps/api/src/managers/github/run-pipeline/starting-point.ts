import { fetchConversation } from './conversation.ts';
import { proceed, type Prepared, type RunContext, type Step } from './context.ts';
import { prepareCheckFixRound } from './prepare-check-fix.ts';
import { prepareConflictRound } from './prepare-conflict.ts';
import { prepareFreshStart } from './prepare-fresh.ts';
import { prepareReviewRound } from './prepare-review.ts';
import type { RoundInput, RoundStart } from './round-start.ts';

type Start = RoundStart & Pick<Prepared, 'conversation'>;

const roundOf = ({ ctx }: { ctx: RunContext }) => {
  const { review, resolvesConflicts, fixesChecks } = ctx.claim.run;

  if (fixesChecks) {
    return prepareCheckFixRound;
  }

  if (resolvesConflicts) {
    return prepareConflictRound;
  }

  return review ? prepareReviewRound : prepareFreshStart;
};

// A first run starts from the default branch's head, a review run from the reviewed code and a
// conflict run from the pull request merged into that head.
export const startingPoint = async ({ ctx, token, cloned }: RoundInput): Promise<Step<Start>> => {
  const conversation = await fetchConversation({ ctx, token });

  if (!conversation.ok) {
    return conversation;
  }

  const round = await roundOf({ ctx })({ ctx, token, cloned });

  if (!round.ok) {
    return round;
  }

  const mergeConflictPaths = round.value.merge?.conflictPaths ?? null;

  return proceed({ ...round.value, conversation: { ...conversation.value, mergeConflictPaths } });
};
