import { z } from 'zod';

// How many different hosts one run may ask the owner about.
export const MAX_HOST_ASKS_PER_RUN = 3;

export const NetworkRequestStatusSchema = z.enum(['pending', 'allowed', 'denied']);

export type NetworkRequestStatus = z.infer<typeof NetworkRequestStatusSchema>;

export type NetworkDecision = Exclude<NetworkRequestStatus, 'pending'>;

export type NetworkRequest = {
  id: number;
  runId: number;
  ticketId: number;
  host: string;
  status: NetworkRequestStatus;
  decidedBy: string | null;
  decidedAt: Date | null;
  createdAt: Date;
};

// Timeline texts. The host never appears in one: it is the agent's choice.
export const HOST_REFUSED_MESSAGE =
  'A request to a host outside the allowlist was refused; asking the owner';
export const TELEGRAM_HOST_ALLOWED_MESSAGE = 'The owner allowed the host for this ticket';
export const TELEGRAM_HOST_DENIED_MESSAGE = 'The owner denied the host';
