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
}

export const EMPTY_CONVERSATION: RunConversation = { issueComments: [], review: null };
