import { Link } from '@tanstack/react-router';
import type { ErrorComponentProps } from '@tanstack/react-router';

import { ErrorNotice } from './ErrorNotice.tsx';

type NotFoundScreenProps = { title?: string; message?: string };

export const NotFoundScreen = ({
  title = 'Page not found',
  message = 'There is nothing at this address.',
}: NotFoundScreenProps) => (
  <>
    <h1>{title}</h1>
    <p>{message}</p>
    <Link to="/">Back to the board</Link>
  </>
);

export const RouteErrorScreen = ({ error, reset }: ErrorComponentProps) => (
  <ErrorNotice error={error} onRetry={reset} />
);
