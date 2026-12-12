export const QUOTE = '"';
const TAB = '\t';
const OCTAL_ESCAPE = /^[0-7]{1,3}/;
const NAME_END = /\r/;
const NAME_END_AT_TAB = /[\t\r]/;
const NAME_BEFORE_TIMESTAMP = /^([\s\S]*)[ \t]\d{4}-\d{2}-\d{2}/;
const WHITESPACE = new Set([' ', TAB, '\r', '\n', '\v', '\f']);
const OCTAL_RADIX = 8;
const OCTAL_DIGITS = 3;
const BACKSLASH = '\\';
const ESCAPE_LENGTH = 2;
// One UTF-16 unit is at most three UTF-8 bytes, and an escape is two units or more for one byte.
const MAX_BYTES_PER_UNIT = 3;
const SIMPLE_ESCAPES = new Map([
  ['a', '\x07'],
  ['b', '\b'],
  ['f', '\f'],
  ['n', '\n'],
  ['r', '\r'],
  ['t', '\t'],
  ['v', '\v'],
]);

type Quoted = { value: string; end: number };

export const isQuoted = ({ text }: { text: string }): boolean => text.startsWith(QUOTE);

export const isSeparator = ({ char }: { char: string }): boolean => char === ' ' || char === TAB;

// git's own isspace stops at space, tab, CR and LF; \v and \f are added so that a name cut here
// is cut at least where git cuts it.
export const isWhitespace = ({ char }: { char: string }): boolean => WHITESPACE.has(char);

// The closing quote is found first, so a quote that never closes costs one scan and no memory.
const closingQuote = ({ text, start }: { text: string; start: number }): number => {
  let index = start + 1;

  while (index < text.length) {
    const char = text.charAt(index);

    if (char === QUOTE) {
      return index;
    }

    index += char === BACKSLASH ? ESCAPE_LENGTH : 1;
  }

  return -1;
};

// git quotes a name with C escapes; "\303\251" is two octal bytes that together are UTF-8 "é".
// The bytes are written into one buffer: a Buffer per escape would cost hundreds of bytes each.
export const decodeQuoted = ({ text, start }: { text: string; start: number }): Quoted | null => {
  const close = closingQuote({ text, start });

  if (close === -1) {
    return null;
  }

  const bytes = Buffer.allocUnsafe((close - start) * MAX_BYTES_PER_UNIT);
  let length = 0;
  let index = start + 1;

  while (index < close) {
    if (text.charAt(index) !== BACKSLASH) {
      const next = text.indexOf(BACKSLASH, index);
      const runEnd = next === -1 || next > close ? close : next;

      length += bytes.write(text.slice(index, runEnd), length, 'utf8');
      index = runEnd;
      continue;
    }

    const octal = OCTAL_ESCAPE.exec(text.slice(index + 1, index + 1 + OCTAL_DIGITS));

    if (octal !== null) {
      bytes[length] = Number.parseInt(octal[0], OCTAL_RADIX);
      length += 1;
      index += 1 + octal[0].length;
      continue;
    }

    const escaped = String.fromCodePoint(text.codePointAt(index + 1) ?? 0);

    length += bytes.write(SIMPLE_ESCAPES.get(escaped) ?? escaped, length, 'utf8');
    index += 1 + escaped.length;
  }

  return { value: bytes.toString('utf8', 0, length), end: close + 1 };
};

// git's -p1: one leading directory goes, whatever it is called ("a/", "b/", "src/").
const stripLeadingComponent = ({ path }: { path: string }): string =>
  path.slice(path.indexOf('/') + 1);

export const withoutPrefix = ({
  path,
  stripPrefix,
}: {
  path: string;
  stripPrefix: boolean;
}): string => (stripPrefix ? stripLeadingComponent({ path }) : path);

// A name field is quoted, or it runs to the end of the line, or to a tab where git ends the
// names of paths with spaces in one (the ---/+++ lines). A carriage return always ends it:
// that is how git reads a patch that went through CRLF.
export const readName = ({ text, endsAtTab }: { text: string; endsAtTab: boolean }): string => {
  if (isQuoted({ text })) {
    return decodeQuoted({ text, start: 0 })?.value ?? text;
  }

  const end = text.search(endsAtTab ? NAME_END_AT_TAB : NAME_END);

  return end === -1 ? text : text.slice(0, end);
};

// A trailing carriage return is how a CRLF patch ends the name; one inside it is part of it.
const withoutTrailing = ({ text, chars }: { text: string; chars: string }): string => {
  let end = text.length;

  while (end > 0 && chars.includes(text.charAt(end - 1))) {
    end -= 1;
  }

  return text.slice(0, end);
};

// On a plain "---"/"+++" line git ends the name at a timestamp, not at the first tab, so
// "a<TAB>b/x<TAB>2020-01-01 ..." names "a<TAB>b/x". Up to it every character is the name, a CR
// too, but not the spaces before the stamp; the readings differ, so all of them come back.
export const readPathLineNames = ({ text }: { text: string }): string[] => {
  const cut = readName({ text, endsAtTab: true });
  const stamped = isQuoted({ text }) ? undefined : NAME_BEFORE_TIMESTAMP.exec(text)?.[1];

  if (stamped === undefined) {
    return [cut];
  }

  return [
    cut,
    withoutTrailing({ text: stamped, chars: '\r' }),
    withoutTrailing({ text: stamped, chars: ' \r' }),
  ];
};
