import {
  QUOTE,
  decodeQuoted,
  isQuoted,
  isSeparator,
  isWhitespace,
  withoutPrefix,
} from './git-patch-names.ts';

type Header = { rest: string; stripPrefix: boolean };

// A quoted header is cut into its words and quoted names; one with more of them than this is
// hostile, and the whole line goes out as one more candidate, so a guard still sees the name
// that opens it without this walking a header of megabytes.
const MAX_HEADER_TOKENS = 64;

// git trusts only the separator where both sides of "a/X b/X" match once the prefix goes. A lone
// separator splits one way, so both halves come back. Lengths agree at one or two separators at
// most, so a header of thousands of them cannot make this quadratic.
const unquotedHalves = ({ rest, stripPrefix }: Header): string[] => {
  const firstSlash = rest.indexOf('/');
  let nextSlash = firstSlash;
  let separators = 0;
  let lastSeparator = -1;
  const same: string[] = [];

  for (let at = 0; at < rest.length; at += 1) {
    if (!isSeparator({ char: rest.charAt(at) })) {
      continue;
    }

    separators += 1;
    lastSeparator = at;

    if (nextSlash !== -1 && nextSlash <= at) {
      nextSlash = rest.indexOf('/', at + 1);
    }

    const leftStart = stripPrefix && firstSlash !== -1 && firstSlash < at ? firstSlash + 1 : 0;
    const rightStart = stripPrefix && nextSlash !== -1 ? nextSlash + 1 : at + 1;

    if (at - leftStart === rest.length - rightStart) {
      const left = rest.slice(leftStart, at);

      if (left === rest.slice(rightStart)) {
        same.push(left);
      }
    }
  }

  if (separators !== 1) {
    return same;
  }

  return [rest.slice(0, lastSeparator), rest.slice(lastSeparator + 1)].map((path) =>
    withoutPrefix({ path, stripPrefix }),
  );
};

// Where git starts looking for a quote: a quoted first name opens the line, otherwise the first
// name begins after its leading component and a quote inside that component is just a character.
const quotesFrom = ({ rest, stripPrefix }: Header): number =>
  stripPrefix && !isQuoted({ text: rest }) ? rest.indexOf('/') + 1 : 0;

// Every word and quoted name of the line is a candidate. Git takes the first quote after the first
// name as the second name and asks only that a space, tab, CR or LF follows a copy of the first:
// whatever sits between the names, and in front of the quote, is free, so no one cut is trusted.
const quotedHeaderTokens = ({ rest, from }: { rest: string; from: number }): string[] => {
  const tokens: string[] = [];
  let wordStart = 0;
  let at = 0;

  const endWord = (): void => {
    if (at > wordStart) {
      tokens.push(rest.slice(wordStart, at));
    }
  };

  while (at < rest.length) {
    if (tokens.length >= MAX_HEADER_TOKENS) {
      return [...tokens, rest];
    }

    const char = rest.charAt(at);

    if (char === QUOTE && at >= from) {
      endWord();

      const quoted = decodeQuoted({ text: rest, start: at });

      if (quoted === null) {
        return [...tokens, rest.slice(at + 1)];
      }

      tokens.push(quoted.value);
      at = quoted.end;
      wordStart = at;
      continue;
    }

    if (isWhitespace({ char })) {
      endWord();
      wordStart = at + 1;
    }

    at += 1;
  }

  endWord();

  return tokens;
};

// The paths a "diff --git" line may name. Only a header-only change (a mode change, an empty
// create or delete) depends on it, and there git's reading of the line decides what is touched.
export const headerNames = ({ rest, stripPrefix }: Header): string[] => {
  const from = quotesFrom({ rest, stripPrefix });

  if (rest.indexOf(QUOTE, from) === -1) {
    return unquotedHalves({ rest, stripPrefix });
  }

  return quotedHeaderTokens({ rest, from }).map((path) => withoutPrefix({ path, stripPrefix }));
};
