import { Link } from '@tanstack/react-router';
import type { ErrorComponentProps } from '@tanstack/react-router';

import { ErrorNotice } from './ErrorNotice.tsx';

export const NotFoundScreen = () => (
  <>
    <h2>Page not found</h2>
    <p>There is nothing at this address.</p>
    <Link to="/">Back to the board</Link>
  </>
);

export const RouteErrorScreen = ({ error, reset }: ErrorComponentProps) => (
  <ErrorNotice error={error} onRetry={reset} />
);
