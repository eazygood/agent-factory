import type { RunStatus } from '@agent-factory/contracts';

export type Run = {
  id: number;
  ticketId: number;
  status: RunStatus;
  workerId: string | null;
  agent: string | null;
  claimedAt: Date | null;
  heartbeatAt: Date | null;
  finishedAt: Date | null;
  branch: string | null;
  pullRequestNumber: number | null;
  pullRequestUrl: string | null;
  workspacePath: string | null;
  logPath: string | null;
  createdAt: Date;
};
