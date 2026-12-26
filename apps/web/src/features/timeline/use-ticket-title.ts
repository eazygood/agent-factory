import { useEffect } from 'react';

const APP_TITLE = 'Agent Factory';

// The tab title is not React state, so an effect is the only way to set it and restore it.
export const useTicketTitle = ({
  ticket,
}: {
  ticket: { issueNumber: number; title: string } | undefined;
}) => {
  const title = ticket ? `#${ticket.issueNumber} ${ticket.title} · ${APP_TITLE}` : APP_TITLE;

  useEffect(() => {
    document.title = title;

    return () => {
      document.title = APP_TITLE;
    };
  }, [title]);
};
