import type { IntakeIssue } from '../../src/entities/intake.ts';

type IntakeOverrides = {
  githubId?: number;
  owner?: string;
  name?: string;
  number?: number;
  body?: string | null;
  labels?: string[];
};

export const sampleIntake = ({
  githubId = 101,
  owner = 'demo',
  name = 'async-utils',
  number = 12,
  body = 'Keep the order.',
  labels = [],
}: IntakeOverrides = {}): IntakeIssue => ({
  repository: { githubId, owner, name },
  issue: { number, title: 'Preserve input order in mapLimit', body, labels },
});
