import { QueryClient } from '@tanstack/react-query';

import { ApiError, isApiError } from './api/api-error.ts';

const MAX_READ_RETRIES = 2;
const FIRST_SERVER_ERROR_STATUS = 500;

const isTransient = (error: unknown) =>
  isApiError({ error, code: 'unreachable' }) ||
  (error instanceof ApiError && error.status >= FIRST_SERVER_ERROR_STATUS);

// Query's default pauses while navigator.onLine is false, which shows "Loading" forever.
// 'always' fetches anyway and reports `unreachable`.
export const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        networkMode: 'always',
        retry: (failureCount, error) => failureCount < MAX_READ_RETRIES && isTransient(error),
      },
    },
  });
