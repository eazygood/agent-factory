import { AppError } from './app-error.ts';

export class TicketNotFoundError extends AppError {
  constructor({ ticketId }: { ticketId: number }) {
    super({ code: 'not_found', message: `Ticket ${ticketId} not found`, statusCode: 404 });
  }
}

export class RunNotFoundError extends AppError {
  constructor({ runId }: { runId: number }) {
    super({ code: 'not_found', message: `Run ${runId} not found`, statusCode: 404 });
  }
}

// No path in the message: the stored log path is a server-side fact the client never sees.
export class RunLogNotFoundError extends AppError {
  constructor({ runId }: { runId: number }) {
    super({ code: 'not_found', message: `Log for run ${runId} not found`, statusCode: 404 });
  }
}

export class RepoNotFoundError extends AppError {
  constructor({ repoId }: { repoId: number }) {
    super({ code: 'not_found', message: `Repo ${repoId} not found`, statusCode: 404 });
  }
}

// No cause and no payload text: a JSON parser message quotes the body, and the body is untrusted.
export class InvalidWebhookPayloadError extends AppError {
  constructor({ message }: { message: string }) {
    super({ code: 'invalid_request', message, statusCode: 400 });
  }
}
