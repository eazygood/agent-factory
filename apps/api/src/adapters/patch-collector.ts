import { EXPORT_PATCH_MAX_BYTES } from '../entities/run-constants.ts';

const BYTES_PER_BASE64_GROUP = 3;
const CHARS_PER_BASE64_GROUP = 4;

// The base64 text of a patch of exactly the byte cap, padding included. The decoded size is
// checked again afterwards, because the last group can still carry a byte or two past the cap.
export const MAX_BASE64_CHARS =
  CHARS_PER_BASE64_GROUP * Math.ceil(EXPORT_PATCH_MAX_BYTES / BYTES_PER_BASE64_GROUP);

// Keeps lines only up to the limit, so a runaway export cannot grow the worker's memory.
export const createPatchCollector = ({
  maxChars = MAX_BASE64_CHARS,
}: { maxChars?: number } = {}) => {
  const lines: string[] = [];
  let chars = 0;
  let over = false;

  return {
    add: ({ line }: { line: string }): void => {
      if (over) {
        return;
      }

      if (chars + line.length > maxChars) {
        over = true;

        return;
      }

      lines.push(line);
      chars += line.length;
    },
    overflowed: (): boolean => over,
    collectedChars: (): number => chars,
    text: (): string => lines.join(''),
  };
};
