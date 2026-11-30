import { parseArgs } from 'node:util';

import { z } from 'zod';

import { loadConfig } from '../config/index.ts';
import { buildSampleIssue, submitSampleIssue } from './sample-issue.ts';

const REPO_PATTERN = /^[^/\s]+\/[^/\s]+$/;
const UNREACHABLE_HINT = 'Is the API running? Start it with pnpm dev.';

const ArgsSchema = z.object({
  issue: z.coerce.number().int().positive().optional(),
  fail: z.boolean().optional(),
  repo: z.string().regex(REPO_PATTERN, 'Expected owner/name').optional(),
});

const main = async () => {
  const { values } = parseArgs({
    options: {
      issue: { type: 'string' },
      fail: { type: 'boolean' },
      repo: { type: 'string' },
    },
  });
  const args = ArgsSchema.parse(values);
  const config = loadConfig({ env: process.env });
  const intake = buildSampleIssue({
    issueNumber: args.issue ?? null,
    fail: args.fail ?? false,
    repo: args.repo ?? null,
  });
  const { result } = await submitSampleIssue({
    apiUrl: `http://${config.apiHost}:${config.apiPort}/api`,
    intake,
  });
  const { owner, name } = intake.repository;
  const issueRef = `${owner}/${name}#${intake.issue.number}`;

  console.log(
    result.created
      ? `Created ticket ${result.ticketId} for ${issueRef}`
      : `Duplicate ignored: ${issueRef} is ticket ${result.ticketId}`,
  );
};

try {
  await main();
} catch (error) {
  process.exitCode = 1;

  if (error instanceof z.ZodError) {
    console.error(z.prettifyError(error));
  } else {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(UNREACHABLE_HINT);
  }
}
