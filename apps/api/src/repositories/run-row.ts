import { RunStatusSchema } from '@agent-factory/contracts';

import type { Run } from '../entities/run.ts';

// Shared by every run-*-repository: one table, so one mapper. Not itself a repository, so the
// sibling-repository import rule does not apply to it.
export type RunRow = {
  id: number;
  ticket_id: number;
  status: string;
  worker_id: string | null;
  agent: string | null;
  claimed_at: Date | null;
  heartbeat_at: Date | null;
  finished_at: Date | null;
  branch: string | null;
  // integer, not int8, so pg already returns a number.
  pull_request_number: number | null;
  pull_request_url: string | null;
  workspace_path: string | null;
  log_path: string | null;
  created_at: Date;
};

export const reverseTransform = ({ row }: { row: RunRow }): Run => ({
  id: row.id,
  ticketId: row.ticket_id,
  status: RunStatusSchema.parse(row.status),
  workerId: row.worker_id,
  agent: row.agent,
  claimedAt: row.claimed_at,
  heartbeatAt: row.heartbeat_at,
  finishedAt: row.finished_at,
  branch: row.branch,
  pullRequestNumber: row.pull_request_number,
  pullRequestUrl: row.pull_request_url,
  workspacePath: row.workspace_path,
  logPath: row.log_path,
  createdAt: row.created_at,
});
