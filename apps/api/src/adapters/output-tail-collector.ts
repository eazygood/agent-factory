// Trimmed only once the text is this many times the limit, so each line costs a concatenation
// and a cut is rare.
const TRIM_THRESHOLD_FACTOR = 2;

// Keeps the end of what it is given, a line break between lines, so a check that prints without
// end cannot grow the worker's memory.
export const createOutputTailCollector = ({ maxCharacters }: { maxCharacters: number }) => {
  let kept = '';
  let hasLines = false;

  return {
    add: ({ line }: { line: string }): void => {
      kept += hasLines ? `\n${line}` : line;
      hasLines = true;

      if (kept.length > maxCharacters * TRIM_THRESHOLD_FACTOR) {
        kept = kept.slice(-maxCharacters);
      }
    },
    text: (): string => kept.slice(-maxCharacters),
  };
};
