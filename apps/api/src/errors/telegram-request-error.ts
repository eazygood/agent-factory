import { AppError } from './app-error.ts';

const HTTP_BAD_GATEWAY = 502;
// The status of a request that failed on the network before any answer came back.
export const NO_RESPONSE_STATUS = 0;

// The message is built from the status, the method and Telegram's numeric error code alone:
// the URL carries the bot token, and Telegram's description and body can quote the owner's text.
export class TelegramRequestError extends AppError {
  readonly method: string;
  // NO_RESPONSE_STATUS when no response came back at all.
  readonly status: number;
  readonly telegramErrorCode: number | undefined;

  constructor({
    method,
    status,
    telegramErrorCode,
    unexpectedResponse = false,
  }: {
    method: string;
    status: number;
    telegramErrorCode?: number;
    unexpectedResponse?: boolean;
  }) {
    const codeNote = telegramErrorCode === undefined ? '' : ` (error code ${telegramErrorCode})`;

    super({
      code: 'internal',
      message: `Telegram request failed: ${status} ${method}${codeNote}${unexpectedResponse ? ' (unexpected response)' : ''}`,
      statusCode: HTTP_BAD_GATEWAY,
    });
    this.method = method;
    this.status = status;
    this.telegramErrorCode = telegramErrorCode;
  }
}
