import { AppError } from './app-error.ts';

const HTTP_BAD_GATEWAY = 502;

// The message is built from the status, the method and the path alone: GitHub's response body,
// its headers and the token that signed the request can carry secrets.
export class GithubRequestError extends AppError {
  readonly status: number;
  readonly path: string;

  constructor({
    status,
    method,
    path,
    unexpectedResponse = false,
  }: {
    status: number;
    method: string;
    path: string;
    unexpectedResponse?: boolean;
  }) {
    const [pathWithoutQuery = path] = path.split('?');

    super({
      code: 'internal',
      message: `GitHub request failed: ${status} ${method} ${pathWithoutQuery}${unexpectedResponse ? ' (unexpected response)' : ''}`,
      statusCode: HTTP_BAD_GATEWAY,
    });
    this.status = status;
    this.path = pathWithoutQuery;
  }
}
