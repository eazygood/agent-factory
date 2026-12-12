import { StringDecoder } from 'node:string_decoder';

export const CONTAINER_LINE_MAX_LENGTH = 1_048_576;
export const LINE_TRUNCATED_MARKER = '…[line truncated]';

const NEWLINE = '\n';
const CARRIAGE_RETURN = '\r';

type LineSplitter = {
  push: (input: { chunk: Buffer }) => void;
  flush: () => void;
};

// A line is never held beyond the cap: what is past it is dropped as it arrives, so a container
// printing megabytes without a newline cannot grow the worker's memory.
export const createLineSplitter = ({
  onLine,
  maxLength = CONTAINER_LINE_MAX_LENGTH,
}: {
  onLine: (input: { line: string }) => void;
  maxLength?: number;
}): LineSplitter => {
  const decoder = new StringDecoder('utf8');
  // One extra character, so the \r of a CRLF after a line of exactly maxLength is not overflow.
  const capacity = maxLength + 1;
  let pending = '';
  let overflowed = false;

  const emit = (): void => {
    const text = !overflowed && pending.endsWith(CARRIAGE_RETURN) ? pending.slice(0, -1) : pending;
    const truncated = overflowed || text.length > maxLength;

    onLine({ line: truncated ? `${text.slice(0, maxLength)}${LINE_TRUNCATED_MARKER}` : text });
    pending = '';
    overflowed = false;
  };

  const append = ({ text }: { text: string }): void => {
    const room = capacity - pending.length;

    pending += text.slice(0, room);
    overflowed ||= text.length > room;
  };

  const consume = ({ text }: { text: string }): void => {
    let start = 0;
    let end = text.indexOf(NEWLINE, start);

    while (end !== -1) {
      append({ text: text.slice(start, end) });
      emit();
      start = end + 1;
      end = text.indexOf(NEWLINE, start);
    }

    append({ text: text.slice(start) });
  };

  return {
    push: ({ chunk }) => {
      consume({ text: decoder.write(chunk) });
    },
    flush: () => {
      consume({ text: decoder.end() });

      if (pending !== '' || overflowed) {
        emit();
      }
    },
  };
};
