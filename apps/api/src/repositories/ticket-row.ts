import { TicketStageSchema } from '@agent-factory/contracts';

import type { NewTicket, Ticket } from '../entities/ticket.ts';

type NewTicketRow = {
  repo_id: number;
  issue_number: number;
  title: string;
  body: string | null;
  labels: string[];
  stage: string;
};

// Split out of ticket-repository to keep that file under the line limit. Not itself a repository.
export type TicketRow = NewTicketRow & {
  id: number;
  has_merge_conflicts: boolean;
  has_failed_checks: boolean;
  issue_closed: boolean;
  created_at: Date;
  updated_at: Date;
};

export const transform = ({ ticket }: { ticket: NewTicket }): NewTicketRow => ({
  repo_id: ticket.repoId,
  issue_number: ticket.issueNumber,
  title: ticket.title,
  body: ticket.body,
  labels: ticket.labels,
  stage: ticket.stage,
});

export const reverseTransform = ({ row }: { row: TicketRow }): Ticket => ({
  id: row.id,
  repoId: row.repo_id,
  issueNumber: row.issue_number,
  title: row.title,
  body: row.body,
  labels: row.labels,
  stage: TicketStageSchema.parse(row.stage),
  hasMergeConflicts: row.has_merge_conflicts,
  hasFailedChecks: row.has_failed_checks,
  issueClosed: row.issue_closed,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});
