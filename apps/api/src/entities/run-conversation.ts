export interface ConversationComment {
  author: string;
  body: string;
}

export interface ReviewLineComment {
  path: string;
  line: number | null;
  body: string;
}

export interface RunConversation {
  issueComments: ConversationComment[];
  review: {
    body: string;
    lineComments: ReviewLineComment[];
    pullRequestComments: ConversationComment[];
  } | null;
  // Null unless the run resolves conflicts; empty when the default branch merged cleanly.
  mergeConflictPaths: string[] | null;
}

export const EMPTY_CONVERSATION: RunConversation = {
  issueComments: [],
  review: null,
  mergeConflictPaths: null,
};
