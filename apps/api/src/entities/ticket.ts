import type { TicketStage } from '@agent-factory/contracts';

export type Ticket = {
  id: number;
  repoId: number;
  issueNumber: number;
  title: string;
  body: string | null;
  labels: string[];
  stage: TicketStage;
  // Set by the worker while the ticket waits in review on a pull request that conflicts with the
  // default branch. A new ticket never has it.
  hasMergeConflicts: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type NewTicket = Omit<Ticket, 'id' | 'createdAt' | 'updatedAt' | 'hasMergeConflicts'>;

// The issue text a ticket is refreshed from. A fetched issue carries no labels, so a snapshot
// without them leaves the stored ones, which a webhook may have changed since the claim.
export type TicketSnapshot = Pick<Ticket, 'title' | 'body'> & Partial<Pick<Ticket, 'labels'>>;
