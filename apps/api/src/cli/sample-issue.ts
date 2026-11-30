import { createHash } from 'node:crypto';

import { ApiErrorBodySchema } from '@agent-factory/contracts';

import { SIMULATED_FAIL_CHECK_LABEL } from '../entities/coding-agent.ts';
import type { IntakeIssue, IntakeResult } from '../entities/intake.ts';

export const DEMO_REPOSITORY = { githubId: 900_001, owner: 'demo', name: 'async-utils' };
export const DEMO_ISSUE_NUMBER = 12;
export const DEMO_ISSUE_TITLE = 'Preserve input order in mapLimit';
export const DEMO_ISSUE_BODY =
  'Preserve input order in `mapLimit` even when tasks finish out of order. Keep the existing concurrency limit and add a regression test.';
const GENERIC_ISSUE_BODY = 'A sample issue submitted by pnpm intake:sample.';

// Keeps a hashed id clear of DEMO_REPOSITORY's, whatever the hash is.
const HASHED_ID_OFFSET = 1_000_000;

// A stable id per repo, so repeat runs hit the same row instead of creating a new repo each time.
export const githubIdForRepo = ({ fullName }: { fullName: string }): number =>
  createHash('sha256').update(fullName).digest().readUInt32BE(0) + HASHED_ID_OFFSET;

type SampleIssueOptions = { issueNumber: number | null; fail: boolean; repo: string | null };

const repositoryFor = ({ repo }: { repo: string | null }): IntakeIssue['repository'] => {
  if (repo === null) return DEMO_REPOSITORY;

  const [owner = '', name = ''] = repo.split('/');

  return { githubId: githubIdForRepo({ fullName: repo }), owner, name };
};

export const buildSampleIssue = ({ issueNumber, fail, repo }: SampleIssueOptions): IntakeIssue => ({
  repository: repositoryFor({ repo }),
  issue: {
    number: issueNumber ?? DEMO_ISSUE_NUMBER,
    title: issueNumber === null ? DEMO_ISSUE_TITLE : `Sample issue #${issueNumber}`,
    body: issueNumber === null ? DEMO_ISSUE_BODY : GENERIC_ISSUE_BODY,
    labels: fail ? [SIMULATED_FAIL_CHECK_LABEL] : [],
  },
});

const errorMessageFrom = async ({ response }: { response: Response }): Promise<string> => {
  const body = ApiErrorBodySchema.safeParse(await response.json().catch(() => null));

  return body.success ? body.data.error.message : `API answered ${response.status}`;
};

export const submitSampleIssue = async ({
  apiUrl,
  intake,
}: {
  apiUrl: string;
  intake: IntakeIssue;
}): Promise<{ status: number; result: IntakeResult }> => {
  const response = await fetch(`${apiUrl}/intake/issues`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(intake),
  }).catch((cause: unknown) => {
    throw new Error(`API not reachable at ${apiUrl}. Is the API running? Start it with pnpm dev.`, {
      cause,
    });
  });

  if (!response.ok) throw new Error(await errorMessageFrom({ response }));

  return { status: response.status, result: (await response.json()) as IntakeResult };
};
