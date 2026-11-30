import type { EventType } from '@agent-factory/contracts';

export type TicketEvent = {
  id: number;
  ticketId: number;
  runId: number | null;
  actor: string;
  type: EventType;
  message: string;
  simulated: boolean;
  payload: Record<string, unknown> | null;
  createdAt: Date;
};

export type NewTicketEvent = Omit<TicketEvent, 'id' | 'createdAt'>;
