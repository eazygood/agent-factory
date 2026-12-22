import { describe, expect, it } from 'vitest';

import { ISSUE_BODY_MAX_LENGTH, ISSUE_TITLE_MAX_LENGTH } from '../../src/entities/telegram.ts';
import { splitIssueText } from '../../src/entities/telegram-issue-text.ts';

describe('splitIssueText', () => {
  it('the first line is the title and the rest, trimmed, is the body', () => {
    expect(splitIssueText({ text: '  Add retries  \n\n  Retry twice.\nThen stop.  \n\n' })).toEqual(
      {
        title: 'Add retries',
        body: 'Retry twice.\nThen stop.',
      },
    );
  });

  it('leading blank lines are skipped for the title', () => {
    expect(splitIssueText({ text: '\n   \r\n\tAdd retries\r\nRetry twice.' })).toEqual({
      title: 'Add retries',
      body: 'Retry twice.',
    });
  });

  it('a single line is a title with an empty body', () => {
    expect(splitIssueText({ text: 'Add retries' })).toEqual({ title: 'Add retries', body: '' });
  });

  it('whitespace only is empty', () => {
    expect(splitIssueText({ text: '' })).toEqual({ refusal: 'empty' });
    expect(splitIssueText({ text: ' \n\t\r\n  ' })).toEqual({ refusal: 'empty' });
  });

  it('a 257-character title is refused', () => {
    const longest = 'a'.repeat(ISSUE_TITLE_MAX_LENGTH);

    expect(splitIssueText({ text: `${longest}a` })).toEqual({ refusal: 'title_too_long' });
    expect(splitIssueText({ text: longest })).toEqual({ title: longest, body: '' });
  });

  it('a body past the limit is refused', () => {
    const longest = 'b'.repeat(ISSUE_BODY_MAX_LENGTH);

    expect(splitIssueText({ text: `Title\n${longest}b` })).toEqual({ refusal: 'body_too_long' });
    expect(splitIssueText({ text: `Title\n${longest}` })).toEqual({
      title: 'Title',
      body: longest,
    });
  });
});
