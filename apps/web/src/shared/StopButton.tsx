import { useRef } from 'react';

import { useStopTicket } from '../api/ticket-mutations.ts';
import { ErrorNotice } from './ErrorNotice.tsx';
import { stopCopy } from './stop-copy.ts';
import styles from './TryAgainButton.module.css';

export const StopButton = ({ ticketId }: { ticketId: number }) => {
  const stop = useStopTicket();
  // `isPending` reaches the screen a tick after the click; the ref stops a second click in that gap.
  const isSending = useRef(false);

  const sendStop = () => {
    if (isSending.current || !window.confirm(stopCopy.confirm)) {
      return;
    }

    isSending.current = true;
    stop.mutate(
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
      <button type="button" disabled={stop.isPending} onClick={sendStop}>
        {stopCopy.stop}
      </button>
      {stop.isError && <ErrorNotice error={stop.error} />}
    </div>
  );
};
