import { useEffect } from 'react';

const APP_TITLE = 'Agent Factory';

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
