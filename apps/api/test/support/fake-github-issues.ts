import type { IssueWriteOutcome, TelegramGithubPort } from '../../src/entities/telegram.ts';

export const ISSUES_TOKEN = 'ghs_fakeIssuesToken';
export const FIRST_ISSUE_NUMBER = 42;
export const FAKE_APP_SLUG = 'factory-app';

type CreatedIssue = { number: number; url: string };
// `throw` stands for createIssue rejecting instead of answering with an outcome.
export type ScriptedCreate = IssueWriteOutcome<CreatedIssue> | 'throw';
// The same for addLabel; past the end of its script every call adds the label.
export type ScriptedLabelWrite = IssueWriteOutcome<object> | 'throw';

export const issueUrlOf = ({ repo, number }: { repo: string; number: number }): string =>
  `https://github.com/${repo}/issues/${number}`;

// Answers createIssue and addLabel from scripts, one entry per call; past its end every call
// succeeds. Every call is recorded, so a test can assert that GitHub was never reached.
export const createFakeGithubIssues = ({
  creates = [],
  labelWrites = [],
  mintFails = false,
}: {
  creates?: ScriptedCreate[];
  labelWrites?: ScriptedLabelWrite[];
  mintFails?: boolean;
} = {}) => {
  const script = [...creates];
  const labelScript = [...labelWrites];
  const mints: { installationId: number; repo: string }[] = [];
  const issues: { token: string; repo: string; title: string; body: string }[] = [];
  const labels: { token: string; repo: string; number: number; label: string }[] = [];
  let nextNumber = FIRST_ISSUE_NUMBER;

  const github: TelegramGithubPort = {
    appSlug: () => Promise.resolve(FAKE_APP_SLUG),
    mintIssuesToken: (input) => {
      mints.push(input);

      return mintFails ? Promise.reject(new Error('mint refused')) : Promise.resolve(ISSUES_TOKEN);
    },
    createIssue: (input) => {
      issues.push(input);

      const scripted = script.shift();

      if (scripted === 'throw') {
        return Promise.reject(new Error('create failed'));
      }

      if (scripted) {
        return Promise.resolve(scripted);
      }

      const number = nextNumber;

      nextNumber += 1;

      return Promise.resolve({
        outcome: 'done',
        number,
        url: issueUrlOf({ repo: input.repo, number }),
      });
    },
    addLabel: (input) => {
      labels.push(input);

      const scripted = labelScript.shift();

      if (scripted === 'throw') {
        return Promise.reject(new Error('label failed'));
      }

      return Promise.resolve(scripted ?? { outcome: 'done' });
    },
  };

  return { github, mints, issues, labels };
};

export type FakeGithubIssues = ReturnType<typeof createFakeGithubIssues>;
