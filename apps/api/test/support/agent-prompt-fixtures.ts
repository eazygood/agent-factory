import { buildAgentPrompt } from '../../src/adapters/agent-prompt.ts';
import type { SessionBrief } from '../../src/entities/coding-agent.ts';
import { EMPTY_CONVERSATION, type RunConversation } from '../../src/entities/run-conversation.ts';
import type { Ticket } from '../../src/entities/ticket.ts';

export const ticketWith = ({ title, body }: { title: string; body: string | null }): Ticket => ({
  id: 1,
  repoId: 1,
  issueNumber: 12,
  title,
  body,
  labels: [],
  stage: 'in_progress',
  createdAt: new Date(),
  updatedAt: new Date(),
  hasMergeConflicts: false,
  hasFailedChecks: false,
  issueClosed: false,
});

type LooseBrief = {
  kind?: SessionBrief['kind'];
  previousFailure?: string | null;
  failedCheck?: SessionBrief['failedCheck'];
};

// Defaults to the first session's brief, the one that adds nothing to the prompt. The cast lets a
// test build a malformed brief on purpose, to show the prompt falls back to the first session's.
export const sessionBrief = ({
  kind = 'first',
  previousFailure = null,
  failedCheck = null,
}: LooseBrief = {}): SessionBrief => ({ kind, previousFailure, failedCheck }) as SessionBrief;

export const promptFor = ({
  title = 'Fix mapLimit',
  body = 'It loses order.',
  brief = sessionBrief(),
  conversation = EMPTY_CONVERSATION,
}: {
  title?: string;
  body?: string | null;
  brief?: SessionBrief;
  conversation?: RunConversation;
} = {}): string => buildAgentPrompt({ ticket: ticketWith({ title, body }), brief, conversation });

// Any spelling a reader could take for a delimiter, whatever the case or the spaces around the
// slash. Only the template's own pairs may remain in a prompt.
export const DELIMITER_LOOKALIKE =
  /<\s*\/?\s*untrusted_(?:issue_comments|issue|check_output|review|pull_request_comments|conflicting_paths)/gi;

export const lookalikesIn = ({ text }: { text: string }): number =>
  [...text.matchAll(DELIMITER_LOOKALIKE)].length;

export const occurrences = ({ text, needle }: { text: string; needle: string }): number =>
  text.split(needle).length - 1;

// The one real block: everything between the first opening and the last closing delimiter.
export const blockBetween = ({
  text,
  open,
  close,
}: {
  text: string;
  open: string;
  close: string;
}): string => text.slice(text.indexOf(open) + open.length, text.lastIndexOf(close));
