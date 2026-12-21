import { ISSUE_BODY_MAX_LENGTH, ISSUE_TITLE_MAX_LENGTH } from './telegram.ts';

export type IssueTextRefusal = 'empty' | 'title_too_long' | 'body_too_long';

export type IssueText = { title: string; body: string } | { refusal: IssueTextRefusal };

const LINE_BREAK = /\r?\n/;
const LINE_SEPARATOR = '\n';

// The owner's message is used as typed: no model rewrites it. The limits are GitHub's, checked
// here so GitHub never has to refuse a draft the owner already confirmed.
export const splitIssueText = ({ text }: { text: string }): IssueText => {
  const lines = text.split(LINE_BREAK);
  const titleIndex = lines.findIndex((line) => line.trim() !== '');

  if (titleIndex === -1) {
    return { refusal: 'empty' };
  }

  const title = lines[titleIndex]!.trim();
  const body = lines
    .slice(titleIndex + 1)
    .join(LINE_SEPARATOR)
    .trim();

  if (title.length > ISSUE_TITLE_MAX_LENGTH) {
    return { refusal: 'title_too_long' };
  }

  if (body.length > ISSUE_BODY_MAX_LENGTH) {
    return { refusal: 'body_too_long' };
  }

  return { title, body };
};
