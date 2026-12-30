import type { TicketStage } from '@agent-factory/contracts';

import {
  DRAFT_PREVIEW_BODY_MAX_LENGTH,
  ISSUE_BODY_MAX_LENGTH,
  ISSUE_TITLE_MAX_LENGTH,
  STATUS_TICKETS_SHOWN_MAX,
} from './telegram.ts';
import type { CheckFixRefusal } from './check-fix.ts';
import type { ConflictRunRefusal } from './conflict-run.ts';
import type { RetryRefusal } from './ticket-retry.ts';

// Every word the bot sends. Telegram keeps bot chats on its servers, so a message carries only
// fixed text, repo slugs, numbers, stage names and links; the draft preview, which echoes the
// owner's own text back to them, is the one exception. Sent as plain text, never with parse_mode.
export const TELEGRAM_REPLIES = {
  help: [
    'Send a message to draft a GitHub issue: the first line is the title, the rest is the body.',
    '/repo: choose the repository for new issues',
    '/status: tickets that are queued, in progress or in review',
    '/help: this message',
  ].join('\n'),
  noLongerAvailable: 'This button is no longer available.',
  somethingWentWrong: 'Something went wrong. Try again in a moment.',
  chooseRepo: 'No repository chosen. Send /repo to choose one.',
  noConnectedRepos: 'No repository is connected to the factory.',
  pickRepo: 'Choose the repository for new issues:',
  repoNotConnected:
    'That repository is not connected to the factory. Send /repo to choose another.',
  emptyIssueText: 'The message is empty. The first line becomes the issue title.',
  titleTooLong: `The first line is the issue title and may be at most ${ISSUE_TITLE_MAX_LENGTH} characters.`,
  bodyTooLong: `The issue body may be at most ${ISSUE_BODY_MAX_LENGTH} characters.`,
  githubRefused:
    'GitHub refused to create the issue. Check that the App may write issues, then press Create issue again.',
  issueMaybeCreated: 'Not sure the issue was created. Check GitHub before sending again.',
  draftCancelled: 'Draft cancelled.',
  draftBusy: 'The draft changed while you pressed. Press the button again.',
  labelRefused:
    'Could not add the label. Check that the App may write issues, then press Start build again.',
  labelMaybeAdded: 'Not sure the label was added. Check the issue on GitHub.',
  queuedAgain: 'Queued again',
  conflictQueued: 'Queued: the agent will resolve the merge conflicts.',
  checkFixQueued: 'Queued: the agent will check the failed tests and fix them.',
  ticketNotFound: 'Ticket not found',
  hostAllowed: 'Allowed for this ticket.',
  hostDenied: 'Denied.',
  alreadyDecided: 'Already decided',
} as const;

// One reply for each way a retry can be refused, in the order the checks are made.
export const RETRY_REFUSAL_REPLIES = {
  not_failed: 'This ticket is no longer failed, so there is nothing to try again.',
  not_retryable: 'Only a ticket that the headless agent failed can be tried again.',
  repo_disconnected: 'The repository is no longer connected to the factory.',
  daily_limit: 'The repository reached its limit of runs for the day. Try again later.',
  run_active: 'A run is already queued or running for this ticket.',
} as const satisfies Record<RetryRefusal, string>;

export const CONFLICT_REFUSAL_REPLIES = {
  no_conflict: 'This pull request has no merge conflicts the agent can resolve.',
  repo_disconnected: 'The repository is no longer connected to the factory.',
  daily_limit: 'The repository reached its limit of runs for the day. Try again later.',
  run_active: 'A run is already queued or running for this ticket.',
} as const satisfies Record<ConflictRunRefusal, string>;

export const CHECK_FIX_REFUSAL_REPLIES = {
  no_failed_checks: 'This pull request has no failed checks the agent can fix.',
  repo_disconnected: 'The repository is no longer connected to the factory.',
  daily_limit: 'The repository reached its limit of runs for the day. Try again later.',
  run_active: 'A run is already queued or running for this ticket.',
} as const satisfies Record<CheckFixRefusal, string>;

export const BUTTON_LABELS = {
  createIssue: 'Create issue',
  cancel: 'Cancel',
  startBuild: 'Start build',
  tryAgain: 'Try again',
  resolveConflicts: 'Resolve conflicts',
  fixChecks: 'Check and fix tests',
  allowHost: 'Allow',
  denyHost: 'Deny',
} as const;

const ELLIPSIS = '…';
const NO_BODY = '(no description)';

const previewBody = ({ body }: { body: string }): string => {
  if (body === '') {
    return NO_BODY;
  }

  // By code point: a UTF-16 slice could cut an emoji in half and Telegram rejects the message.
  const characters = [...body];

  if (characters.length <= DRAFT_PREVIEW_BODY_MAX_LENGTH) {
    return body;
  }

  return `${characters.slice(0, DRAFT_PREVIEW_BODY_MAX_LENGTH).join('')}${ELLIPSIS}`;
};

export const draftPreviewText = ({
  repo,
  title,
  body,
}: {
  repo: string;
  title: string;
  body: string;
}): string => [`New issue in ${repo}`, '', `Title: ${title}`, '', previewBody({ body })].join('\n');

export const issueCreatedText = ({
  repo,
  issueNumber,
  url,
}: {
  repo: string;
  issueNumber: number;
  url: string;
}): string =>
  `Created issue #${issueNumber} in ${repo}.\n${url}\nStart build adds the factory label.`;

export const issueAlreadyCreatedText = ({
  repo,
  issueNumber,
  url,
}: {
  repo: string;
  issueNumber: number;
  url: string;
}): string => `Issue #${issueNumber} in ${repo} was already created.\n${url}`;

export const repoNotReadyText = ({ repo }: { repo: string }): string =>
  `${repo} is not connected to the factory, so no issue was created.`;

export const buildRepoNotReadyText = ({ repo }: { repo: string }): string =>
  `${repo} is not connected to the factory, so the label was not added.`;

export const buildAlreadyStartedText = ({ issueNumber }: { issueNumber: number }): string =>
  `Build already started for #${issueNumber}.`;

export const labelAddedText = ({ issueNumber }: { issueNumber: number }): string =>
  `Label added to #${issueNumber}. Waiting for the factory to queue it.`;

export const buildQueuedText = ({ issueNumber }: { issueNumber: number }): string =>
  `Build queued for #${issueNumber}.`;

export const noTicketYetText = ({ issueNumber }: { issueNumber: number }): string =>
  `Label added to #${issueNumber}, but no ticket yet. Is \`pnpm smee\` running?`;

export const repoSelectedText = ({ repo }: { repo: string }): string =>
  `New issues will go to ${repo}.`;

export const openTicketsText = ({
  repo,
  tickets,
}: {
  repo: string;
  tickets: { issueNumber: number; stage: TicketStage }[];
}): string => {
  if (tickets.length === 0) {
    return `No ticket in ${repo} is queued, in progress, in review or failed.`;
  }

  const lines = tickets
    .slice(0, STATUS_TICKETS_SHOWN_MAX)
    .map(({ issueNumber, stage }) => `#${issueNumber} ${stage}`);
  const hidden = tickets.length - lines.length;
  const more = hidden > 0 ? [`and ${hidden} more`] : [];

  return [`Open tickets in ${repo}:`, ...lines, ...more].join('\n');
};
