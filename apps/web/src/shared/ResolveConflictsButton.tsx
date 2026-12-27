import { useRef } from 'react';

import { useResolveConflicts } from '../api/ticket-mutations.ts';
import { ErrorNotice } from './ErrorNotice.tsx';
import { retryCopy } from './retry-copy.ts';
import styles from './TryAgainButton.module.css';

export const ResolveConflictsButton = ({ ticketId }: { ticketId: number }) => {
  const resolve = useResolveConflicts();
  // `isPending` reaches the screen a tick after the click; the ref stops a second click in that gap.
  const isSending = useRef(false);

  const sendResolve = () => {
    if (isSending.current) {
      return;
    }

    isSending.current = true;
    resolve.mutate(
      { ticketId },
      {
        onSettled: () => {
          isSending.current = false;
        },
      },
    );
  };

  return (
    <div className={styles.tryAgain}>
      <button type="button" disabled={resolve.isPending} onClick={sendResolve}>
        {retryCopy.resolveConflicts}
      </button>
      {resolve.isError && <ErrorNotice error={resolve.error} />}
    </div>
  );
};
