import { describe, expect, it } from 'vitest';

import { GithubRequestError } from '../../src/errors/github-request-error.ts';
import { errorDetailsOf } from '../../src/managers/telegram/error-name.ts';

const HTTP_UNPROCESSABLE = 422;

describe('the details logged for a failed request', () => {
  it('names the status and the path of a GitHub failure, without its query', () => {
    const error = new GithubRequestError({
      status: HTTP_UNPROCESSABLE,
      method: 'POST',
      path: '/app/installations/7/access_tokens?secret=1',
    });

    expect(errorDetailsOf({ error })).toEqual({
      errorName: 'GithubRequestError',
      status: HTTP_UNPROCESSABLE,
      path: '/app/installations/7/access_tokens',
    });
  });

  it('names only the class of any other error', () => {
    expect(errorDetailsOf({ error: new Error('contains a secret') })).toEqual({
      errorName: 'Error',
    });
  });
});
