import type { EventType } from '@agent-factory/contracts';

import { GITHUB_URL } from './github-url.ts';
import { TELEGRAM_MESSAGE_MAX_LENGTH } from './telegram.ts';

// The events the bot tells the owner about. run_finished is told only when the run failed.
export const NOTIFIED_EVENT_TYPES = [
  'pull_request_opened',
  'pull_request_updated',
  'pull_request_reopened',
  'run_finished',
  'pull_request_merged',
  'pull_request_closed',
  'pull_request_conflicted',
  'pull_request_conflicts_cleared',
  'pull_request_checks_failed',
  'pull_request_checks_passed',
  'host_refused',
] satisfies EventType[];

// The end of "Pull request #5 for issue #12 in owner/name ...".
const PULL_REQUEST_CHANGE_BY_EVENT_TYPE: Partial<Record<EventType, string>> = {
  pull_request_opened: 'is ready for review',
  pull_request_updated: 'is ready for review',
  pull_request_reopened: 'is ready for review',
  pull_request_merged: 'was merged',
  pull_request_closed: 'was closed without merging',
  pull_request_conflicted: 'has merge conflicts',
  pull_request_conflicts_cleared: 'no longer has merge conflicts',
  pull_request_checks_failed: 'has failing checks',
  pull_request_checks_passed: 'has passing checks again',
};

const SIMULATED_PREFIX = 'SIMULATED: ';

// Everything a notification may say about a ticket, all of it stored by the factory: never the
// ticket's title or body, which are the issue's text.
export type NotificationFacts = {
  simulated: boolean;
  repo: string;
  issueNumber: number;
  // Null until the run has opened its pull request.
  pullRequestNumber: number | null;
  ticketId: number;
  dashboardUrl: string | null;
};

const headlineOf = ({ facts, text }: { facts: NotificationFacts; text: string }): string =>
  facts.simulated ? `${SIMULATED_PREFIX}${text}` : text;

const linkLinesOf = ({ facts }: { facts: NotificationFacts }): string[] => {
  const { repo, issueNumber, pullRequestNumber, ticketId, dashboardUrl } = facts;

  return [
    ...(pullRequestNumber === null
      ? []
      : [`Pull request: ${GITHUB_URL}/${repo}/pull/${pullRequestNumber}`]),
    `Issue: ${GITHUB_URL}/${repo}/issues/${issueNumber}`,
    ...(dashboardUrl === null ? [] : [`Dashboard: ${dashboardUrl}/tickets/${ticketId}`]),
  ];
};

const issueIn = ({ facts }: { facts: NotificationFacts }): string =>
  `for issue #${facts.issueNumber} in ${facts.repo}`;

// Null for an event type that is not about a pull request.
export const pullRequestNotificationText = ({
  facts,
  type,
}: {
  facts: NotificationFacts;
  type: EventType;
}): string | null => {
  const change = PULL_REQUEST_CHANGE_BY_EVENT_TYPE[type];

  if (change === undefined) {
    return null;
  }

  const { pullRequestNumber } = facts;
  const subject =
    pullRequestNumber === null ? 'The pull request' : `Pull request #${pullRequestNumber}`;
  const text = `${subject} ${issueIn({ facts })} ${change}.`;

  return [headlineOf({ facts, text }), ...linkLinesOf({ facts })].join('\n');
};

// `reason` is the failure text the run stored, one of RUN_FAILURES: fixed templates, never the
// agent's own. A check's configured name may appear in them.
export const runFailedNotificationText = ({
  facts,
  reason,
}: {
  facts: NotificationFacts;
  reason: string;
}): string =>
  [
    headlineOf({ facts, text: `Run failed ${issueIn({ facts })}.` }),
    `Reason: ${reason}`,
    ...linkLinesOf({ facts }),
  ].join('\n');

// The host is the agent's choice; the caller sends only a plain DNS name, shown so it is no link.
export const hostAskNotificationText = ({
  facts,
  host,
}: {
  facts: NotificationFacts;
  host: string;
}): string =>
  [
    `The agent working ${issueIn({ facts })} was refused a request to ${host.replaceAll('.', '[.]')}.`,
    'Allow this host for this ticket?',
    ...linkLinesOf({ facts }),
  ].join('\n');

const FINDINGS_CUT_NOTE = '\n[cut]';
const PUSHED_LINE = 'A fix was pushed to the pull request.';
const NOT_PUSHED_LINE = 'Nothing was pushed.';

// `findings` is the agent's own text, untrusted: the caller sends it as plain text with no link
// preview, and it is cut here so the whole message fits Telegram's limit.
export const checkFixFinishedText = ({
  facts,
  findings,
  pushed,
}: {
  facts: NotificationFacts;
  findings: string;
  pushed: boolean;
}): string => {
  const head = [
    headlineOf({ facts, text: `The agent checked the failed tests ${issueIn({ facts })}.` }),
    pushed ? PUSHED_LINE : NOT_PUSHED_LINE,
  ].join('\n');
  const tail = linkLinesOf({ facts }).join('\n');
  const room = TELEGRAM_MESSAGE_MAX_LENGTH - [...`${head}\n\n\n\n${tail}`].length;
  const characters = [...findings];
  const shown =
    characters.length <= room
      ? findings
      : `${characters.slice(0, room - FINDINGS_CUT_NOTE.length).join('')}${FINDINGS_CUT_NOTE}`;

  return `${head}\n\n${shown}\n\n${tail}`;
};
