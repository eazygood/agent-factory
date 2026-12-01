const MS_PER_SECOND = 1000;
const JUST_NOW_SECONDS = 5;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86_400;

// The server clock can run ahead of the browser's, so a negative age reads as "just now".
export const formatRelativeTime = ({ from, now }: { from: string; now: number }) => {
  const seconds = Math.floor((now - Date.parse(from)) / MS_PER_SECOND);

  if (seconds < JUST_NOW_SECONDS) {
    return 'just now';
  }

  if (seconds < SECONDS_PER_MINUTE) {
    return `${seconds}s ago`;
  }

  if (seconds < SECONDS_PER_HOUR) {
    return `${Math.floor(seconds / SECONDS_PER_MINUTE)}m ago`;
  }

  if (seconds < SECONDS_PER_DAY) {
    return `${Math.floor(seconds / SECONDS_PER_HOUR)}h ago`;
  }

  return `${Math.floor(seconds / SECONDS_PER_DAY)}d ago`;
};

// en-GB gives zero-padded 24-hour HH:MM:SS in the viewer's own time zone.
export const formatClockTime = ({ from }: { from: string }) =>
  new Date(from).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
