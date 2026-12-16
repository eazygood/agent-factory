import { useRef } from 'react';

import { useRetryTicket } from '../../api/ticket-mutations.ts';
import { ErrorNotice } from '../../shared/ErrorNotice.tsx';
import { sessionsCopy } from '../../shared/sessions-copy.ts';
import styles from './TryAgainButton.module.css';

export const TryAgainButton = ({ ticketId }: { ticketId: number }) => {
  const retry = useRetryTicket();
  // `isPending` reaches the screen a tick after the click; the ref stops a second click in that gap.
  const isSending = useRef(false);

  const sendRetry = () => {
    if (isSending.current) {
      return;
    }

    isSending.current = true;
    retry.mutate(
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
      <button type="button" disabled={retry.isPending} onClick={sendRetry}>
        {sessionsCopy.tryAgain}
      </button>
      {retry.isError && <ErrorNotice error={retry.error} />}
    </div>
  );
};
