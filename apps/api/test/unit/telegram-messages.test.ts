import { describe, expect, it } from 'vitest';

import {
  DRAFT_PREVIEW_BODY_MAX_LENGTH,
  STATUS_TICKETS_SHOWN_MAX,
} from '../../src/entities/telegram.ts';
import { draftPreviewText, openTicketsText } from '../../src/entities/telegram-messages.ts';

const REPO = 'factory-owner/gamma';
// One code point, two UTF-16 units: a slice by units can land in the middle of it.
const EMOJI = '😀';

describe('draftPreviewText', () => {
  const previewOf = ({ body }: { body: string }) =>
    draftPreviewText({ repo: REPO, title: 'T', body });

  it('cuts a long body by code point, so an emoji is never split in half', () => {
    const body = `a${EMOJI.repeat(DRAFT_PREVIEW_BODY_MAX_LENGTH)}`;
    const preview = previewOf({ body }).split('\n').at(-1)!;

    expect(preview).toBe(`a${EMOJI.repeat(DRAFT_PREVIEW_BODY_MAX_LENGTH - 1)}…`);
    expect(preview).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });

  it('keeps a body of exactly the limit whole, emoji included', () => {
    const body = EMOJI.repeat(DRAFT_PREVIEW_BODY_MAX_LENGTH);

    expect(previewOf({ body }).split('\n').at(-1)).toBe(body);
  });

  it('says so when there is no body', () => {
    expect(previewOf({ body: '' }).split('\n').at(-1)).toBe('(no description)');
  });
});

describe('openTicketsText', () => {
  const ticketsOf = ({ count }: { count: number }) =>
    Array.from({ length: count }, (_, index) => ({
      issueNumber: index + 1,
      stage: 'queued' as const,
    }));

  it('lists every ticket up to the cap, with no summary line', () => {
    const lines = openTicketsText({
      repo: REPO,
      tickets: ticketsOf({ count: STATUS_TICKETS_SHOWN_MAX }),
    }).split('\n');

    expect(lines).toHaveLength(STATUS_TICKETS_SHOWN_MAX + 1);
    expect(lines.at(-1)).toBe(`#${STATUS_TICKETS_SHOWN_MAX} queued`);
  });

  it('shows the cap and counts the rest, so the reply stays under Telegram’s size limit', () => {
    const extra = 3;
    const lines = openTicketsText({
      repo: REPO,
      tickets: ticketsOf({ count: STATUS_TICKETS_SHOWN_MAX + extra }),
    }).split('\n');

    expect(lines).toHaveLength(STATUS_TICKETS_SHOWN_MAX + 2);
    expect(lines.at(-2)).toBe(`#${STATUS_TICKETS_SHOWN_MAX} queued`);
    expect(lines.at(-1)).toBe(`and ${extra} more`);
  });
});
