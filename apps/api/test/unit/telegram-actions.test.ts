import { describe, expect, it } from 'vitest';

import { TELEGRAM_CALLBACK_DATA_MAX_BYTES } from '../../src/entities/telegram.ts';
import { decodeAction, encodeAction } from '../../src/entities/telegram-actions.ts';
import type { TelegramAction } from '../../src/entities/telegram-actions.ts';

const DRAFT_ID = 12;
const TICKET_ID = 7;
const REPO_ID = 3;

describe('telegram button actions', () => {
  it('actions round-trip and stay within 64 bytes', () => {
    const cases: { action: TelegramAction; data: string }[] = [
      { action: { kind: 'create_issue', draftId: DRAFT_ID }, data: 'create:12' },
      { action: { kind: 'cancel_draft', draftId: DRAFT_ID }, data: 'cancel:12' },
      { action: { kind: 'start_build', draftId: DRAFT_ID }, data: 'build:12' },
      { action: { kind: 'retry_ticket', ticketId: TICKET_ID }, data: 'retry:7' },
      { action: { kind: 'resolve_conflicts', ticketId: TICKET_ID }, data: 'resolve:7' },
      { action: { kind: 'select_repo', repoId: REPO_ID }, data: 'repo:3' },
      { action: { kind: 'allow_host', requestId: 5 }, data: 'allow:5' },
      { action: { kind: 'deny_host', requestId: 5 }, data: 'deny:5' },
      {
        action: { kind: 'create_issue', draftId: Number.MAX_SAFE_INTEGER },
        data: `create:${Number.MAX_SAFE_INTEGER}`,
      },
    ];

    for (const { action, data } of cases) {
      const encoded = encodeAction({ action });

      expect(encoded).toBe(data);
      expect(Buffer.byteLength(encoded)).toBeLessThanOrEqual(TELEGRAM_CALLBACK_DATA_MAX_BYTES);
      expect(decodeAction({ data: encoded })).toEqual(action);
    }
  });

  it('unknown or malformed data decodes to null', () => {
    const malformed = [
      'retry:',
      'retry:-1',
      'x:1',
      'create:1:2',
      'create:0',
      'create:01',
      'create:1.5',
      'create: 1',
      'CREATE:1',
      'create:99999999999999999999',
      '',
      'create',
    ];

    for (const data of malformed) {
      expect(decodeAction({ data })).toBeNull();
    }
  });
});
