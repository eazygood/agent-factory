import type { RunReview } from './run.ts';

export const FACTORY_LABEL = 'factory';
export const GITHUB_WEBHOOK_ACTOR = 'github-webhook';
export const ISSUE_BODY_SNAPSHOT_MAX_LENGTH = 60_000;
// The branch the factory pushes for an issue is named `factory/issue-<n>`, whatever the run.
export const FACTORY_BRANCH_PREFIX = 'factory/issue-';
// GitHub's own limit on a branch name, so a longer one is not a real ref.
export const PULL_REQUEST_HEAD_REF_MAX_LENGTH = 255;

export type GithubRepoRef = { githubId: number; owner: string; name: string };

export type IssueSnapshot = {
  number: number;
  title: string;
  body: string | null;
  labels: string[];
};

export type GithubDelivery = { deliveryId: string; event: string; action: string | null };

export type WebhookOutcome = 'handled' | 'ignored' | 'duplicate';

// GitHub's own reasons for closing an issue. Anything else parses to null.
export const ISSUE_CLOSE_REASONS = ['completed', 'not_planned', 'duplicate'] as const;
export type IssueCloseReason = (typeof ISSUE_CLOSE_REASONS)[number];

export type GithubWebhook =
  | { kind: 'ping' }
  | { kind: 'ignored' }
  | {
      kind: 'installation_added';
      installationId: number;
      accountLogin: string;
      repositories: GithubRepoRef[];
    }
  // githubIds null: the whole installation is gone
  | { kind: 'installation_removed'; installationId: number; githubIds: number[] | null }
  | {
      kind: 'issue_labeled';
      repository: GithubRepoRef;
      label: string;
      sender: string;
      issue: IssueSnapshot;
    }
  | {
      kind: 'issue_closed';
      repoGithubId: number;
      issueNumber: number;
      reason: IssueCloseReason | null;
    }
  | { kind: 'issue_reopened'; repoGithubId: number; issueNumber: number }
  // headRef is only the filter at the boundary; the outcome matches by repo and number.
  | {
      kind: 'pull_request_closed';
      repoGithubId: number;
      number: number;
      merged: boolean;
      headRef: string;
      headCommit: string;
    }
  | {
      kind: 'pull_request_review';
      repoGithubId: number;
      number: number;
      headRef: string;
      sender: string;
      review: RunReview;
    };

export type GithubWebhookOf<Kind extends GithubWebhook['kind']> = Extract<
  GithubWebhook,
  { kind: Kind }
>;
