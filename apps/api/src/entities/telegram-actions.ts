import { TELEGRAM_CALLBACK_DATA_MAX_BYTES } from './telegram.ts';

// What a button press asks for. A button carries only an id: Telegram keeps the data on its
// servers and returns it as typed, so the bot looks everything else up again.
export type TelegramAction =
  | { kind: 'create_issue' | 'cancel_draft' | 'start_build'; draftId: number }
  | { kind: 'retry_ticket' | 'resolve_conflicts' | 'fix_checks'; ticketId: number }
  | { kind: 'select_repo'; repoId: number }
  | { kind: 'allow_host' | 'deny_host'; requestId: number };

const PREFIX_BY_KIND = {
  create_issue: 'create',
  cancel_draft: 'cancel',
  start_build: 'build',
  retry_ticket: 'retry',
  resolve_conflicts: 'resolve',
  fix_checks: 'fixchecks',
  select_repo: 'repo',
  allow_host: 'allow',
  deny_host: 'deny',
} as const satisfies Record<TelegramAction['kind'], string>;

type ActionPrefix = (typeof PREFIX_BY_KIND)[TelegramAction['kind']];

// A positive id with no sign, leading zero or fraction, so each action has exactly one encoding.
const ACTION_DATA_PATTERN = /^([a-z]+):([1-9]\d*)$/;

const idOf = ({ action }: { action: TelegramAction }): number => {
  if ('ticketId' in action) {
    return action.ticketId;
  }

  if (action.kind === 'select_repo') {
    return action.repoId;
  }

  if ('requestId' in action) {
    return action.requestId;
  }

  return action.draftId;
};

export const encodeAction = ({ action }: { action: TelegramAction }): string =>
  `${PREFIX_BY_KIND[action.kind]}:${idOf({ action })}`;

const actionOf = ({ prefix, id }: { prefix: ActionPrefix; id: number }): TelegramAction => {
  if (prefix === 'retry') {
    return { kind: 'retry_ticket', ticketId: id };
  }

  if (prefix === 'resolve') {
    return { kind: 'resolve_conflicts', ticketId: id };
  }

  if (prefix === 'fixchecks') {
    return { kind: 'fix_checks', ticketId: id };
  }

  if (prefix === 'repo') {
    return { kind: 'select_repo', repoId: id };
  }

  if (prefix === 'cancel') {
    return { kind: 'cancel_draft', draftId: id };
  }

  if (prefix === 'allow') {
    return { kind: 'allow_host', requestId: id };
  }

  if (prefix === 'deny') {
    return { kind: 'deny_host', requestId: id };
  }

  if (prefix === 'build') {
    return { kind: 'start_build', draftId: id };
  }

  return { kind: 'create_issue', draftId: id };
};

const isActionPrefix = (prefix: string): prefix is ActionPrefix =>
  Object.values<string>(PREFIX_BY_KIND).includes(prefix);

// Null for anything this bot did not write: an old button, or data from someone else's client.
export const decodeAction = ({ data }: { data: string }): TelegramAction | null => {
  if (Buffer.byteLength(data) > TELEGRAM_CALLBACK_DATA_MAX_BYTES) {
    return null;
  }

  const [, prefix, digits] = ACTION_DATA_PATTERN.exec(data) ?? [];
  const id = Number(digits);

  if (prefix === undefined || !isActionPrefix(prefix) || !Number.isSafeInteger(id)) {
    return null;
  }

  return actionOf({ prefix, id });
};
