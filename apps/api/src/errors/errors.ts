import { AppError } from './app-error.ts';

export class TicketNotFoundError extends AppError {
  constructor({ ticketId }: { ticketId: number }) {
    super({ code: 'not_found', message: `Ticket ${ticketId} not found`, statusCode: 404 });
  }
}
