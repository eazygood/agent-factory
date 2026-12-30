import { useRef } from 'react';

import { useFixChecks } from '../api/ticket-mutations.ts';
import { ErrorNotice } from './ErrorNotice.tsx';
import { retryCopy } from './retry-copy.ts';
import styles from './TryAgainButton.module.css';

export const FixChecksButton = ({ ticketId }: { ticketId: number }) => {
  const fix = useFixChecks();
  // `isPending` reaches the screen a tick after the click; the ref stops a second click in that gap.
  const isSending = useRef(false);

  const sendFix = () => {
    if (isSending.current) {
      return;
    }

    isSending.current = true;
    fix.mutate(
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
      <button type="button" disabled={fix.isPending} onClick={sendFix}>
        {retryCopy.fixChecks}
      </button>
      {fix.isError && <ErrorNotice error={fix.error} />}
    </div>
  );
};
