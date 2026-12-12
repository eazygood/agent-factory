import { REDACTED_PLACEHOLDER } from './run-constants.ts';

const SECRET_PATTERNS = [/sk-ant-[\w-]+/g, /gh[pousr]_\w+/g, /github_pat_\w+/g];

type Span = { start: number; end: number };

const literalSpans = ({ text, literal }: { text: string; literal: string }): Span[] => {
  const spans: Span[] = [];
  let start = text.indexOf(literal);

  while (start !== -1) {
    spans.push({ start, end: start + literal.length });
    // One past the start, so a secret that overlaps itself ("aa" in "aaa") is covered whole.
    start = text.indexOf(literal, start + 1);
  }

  return spans;
};

const patternSpans = ({ text, pattern }: { text: string; pattern: RegExp }): Span[] =>
  [...text.matchAll(pattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));

// A secret is also tried without surrounding whitespace: it often arrives with the newline
// of the file or variable it was read from, and the log lines never carry that newline.
const secretCandidates = ({ secrets }: { secrets: readonly string[] }): Set<string> => {
  const candidates = new Set<string>();

  for (const secret of secrets) {
    const trimmed = secret.trim();

    if (trimmed === '') {
      continue;
    }

    candidates.add(secret);
    candidates.add(trimmed);
  }

  return candidates;
};

// Overlapping spans become one, so a partly shared secret leaves nothing behind. Touching spans
// stay apart: "[REDACTED][REDACTED]" must come back unchanged.
const mergeOverlapping = ({ spans }: { spans: Span[] }): Span[] => {
  const merged: Span[] = [];

  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);

    if (last && span.start < last.end) {
      last.end = Math.max(last.end, span.end);
      continue;
    }

    merged.push({ ...span });
  }

  return merged;
};

// Every match is found in the original text, so a replacement is never searched again, and an
// existing placeholder counts as a match: redacting redacted text changes nothing.
export const redact = ({ text, secrets }: { text: string; secrets: readonly string[] }): string => {
  const spans = [
    ...literalSpans({ text, literal: REDACTED_PLACEHOLDER }),
    ...[...secretCandidates({ secrets })].flatMap((literal) => literalSpans({ text, literal })),
    ...SECRET_PATTERNS.flatMap((pattern) => patternSpans({ text, pattern })),
  ];
  let redacted = '';
  let cursor = 0;

  for (const { start, end } of mergeOverlapping({ spans })) {
    redacted += text.slice(cursor, start) + REDACTED_PLACEHOLDER;
    cursor = end;
  }

  return redacted + text.slice(cursor);
};
