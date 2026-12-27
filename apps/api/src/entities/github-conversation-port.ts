import type { ConversationComment, ReviewLineComment } from './run-conversation.ts';
import type { CallLimits } from './run-ports.ts';

type ReviewTarget = { token: string; repo: string; number: number; reviewId: number } & CallLimits;

export interface GithubConversationPort {
  // Oldest first; a pull request number gives its conversation comments.
  fetchIssueComments(
    input: { token: string; repo: string; number: number } & CallLimits,
  ): Promise<ConversationComment[]>;
  fetchReviewBody(input: ReviewTarget): Promise<string>;
  fetchReviewLineComments(input: ReviewTarget): Promise<ReviewLineComment[]>;
}
