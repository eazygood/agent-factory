import { CLOSE_REASONS, type CloseReason } from '@agent-factory/contracts';
import { useRef, useState } from 'react';

import { useCloseTicket } from '../api/ticket-mutations.ts';
import styles from './CloseButton.module.css';
import { closeCopy, closeReasonLabels } from './close-copy.ts';
import { ErrorNotice } from './ErrorNotice.tsx';
import tryAgainStyles from './TryAgainButton.module.css';

export const CloseButton = ({ ticketId }: { ticketId: number }) => {
  const close = useCloseTicket();
  const [isPicking, setIsPicking] = useState(false);
  const [reason, setReason] = useState<CloseReason | null>(null);
  // `isPending` reaches the screen a tick after the click; the ref stops a second click in that gap.
  const isSending = useRef(false);

  const sendClose = () => {
    if (isSending.current || reason === null) {
      return;
    }

    isSending.current = true;
    close.mutate(
      { ticketId, reason },
      {
        onSettled: () => {
          isSending.current = false;
        },
      },
    );
  };

  const cancel = () => {
    setIsPicking(false);
    setReason(null);
  };

  return (
    <div className={tryAgainStyles.tryAgain}>
      {!isPicking && (
        <button type="button" onClick={() => setIsPicking(true)}>
          {closeCopy.close}
        </button>
      )}
      {isPicking && (
        <fieldset className={styles.picker} disabled={close.isPending}>
          <legend>{closeCopy.legend}</legend>
          {CLOSE_REASONS.map((value) => (
            <label key={value}>
              <input
                type="radio"
                name={`close-reason-${ticketId}`}
                value={value}
                checked={reason === value}
                onChange={() => setReason(value)}
              />
              {closeReasonLabels[value]}
            </label>
          ))}
          <span className={styles.actions}>
            <button type="button" disabled={reason === null} onClick={sendClose}>
              {close.isPending ? closeCopy.closing : closeCopy.confirm}
            </button>
            <button type="button" onClick={cancel}>
              {closeCopy.cancel}
            </button>
          </span>
        </fieldset>
      )}
      {close.isError && <ErrorNotice error={close.error} />}
    </div>
  );
};
