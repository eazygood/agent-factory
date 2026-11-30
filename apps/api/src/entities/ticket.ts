import type { TicketStage } from '@agent-factory/contracts';

export type Ticket = {
  id: number;
  repoId: number;
  issueNumber: number;
  title: string;
  body: string | null;
  labels: string[];
  stage: TicketStage;
  createdAt: Date;
  updatedAt: Date;
};

export type NewTicket = Omit<Ticket, 'id' | 'createdAt' | 'updatedAt'>;
