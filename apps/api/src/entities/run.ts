import type { RunStatus } from '@agent-factory/contracts';

export type Run = {
  id: number;
  ticketId: number;
  status: RunStatus;
  workerId: string | null;
  agent: string | null;
  claimedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
};
