import { z } from 'zod';

import type { TelegramSender, TelegramUpdate } from '../../entities/telegram.ts';

const PRIVATE_CHAT_TYPE = 'private';

const UserSchema = z.object({ id: z.int() });
const ChatSchema = z.object({ id: z.int(), type: z.string() });
const MessageSchema = z.object({
  text: z.string().optional(),
  from: UserSchema.optional(),
  chat: ChatSchema,
});
const CallbackQuerySchema = z.object({
  id: z.string(),
  data: z.string().optional(),
  from: UserSchema,
  message: z.object({ message_id: z.int(), chat: ChatSchema }).optional(),
});

// A part that does not fit is dropped, not thrown: one odd update must not keep the whole batch
// from being read, because the offset only moves past updates that were read.
const RawUpdateSchema = z.object({
  update_id: z.int(),
  message: MessageSchema.optional().catch(undefined),
  callback_query: CallbackQuerySchema.optional().catch(undefined),
});

type RawUpdate = z.infer<typeof RawUpdateSchema>;
type RawChat = z.infer<typeof ChatSchema>;

const senderOf = ({ userId, chat }: { userId: number; chat: RawChat }): TelegramSender => ({
  userId,
  chatId: chat.id,
  isPrivateChat: chat.type === PRIVATE_CHAT_TYPE,
});

const fromMessage = ({
  updateId,
  message,
}: {
  updateId: number;
  message: NonNullable<RawUpdate['message']>;
}): TelegramUpdate => {
  if (message.from === undefined) {
    return { updateId, kind: 'other', sender: null };
  }

  const sender = senderOf({ userId: message.from.id, chat: message.chat });

  if (message.text === undefined || !sender.isPrivateChat) {
    return { updateId, kind: 'other', sender };
  }

  return { updateId, kind: 'text', sender, text: message.text };
};

const fromCallbackQuery = ({
  updateId,
  callbackQuery,
}: {
  updateId: number;
  callbackQuery: NonNullable<RawUpdate['callback_query']>;
}): TelegramUpdate => {
  const { message, data } = callbackQuery;

  // A button on an inline-mode message has no chat to answer in.
  if (message === undefined) {
    return { updateId, kind: 'other', sender: null };
  }

  const sender = senderOf({ userId: callbackQuery.from.id, chat: message.chat });

  if (data === undefined || !sender.isPrivateChat) {
    return { updateId, kind: 'other', sender };
  }

  return {
    updateId,
    kind: 'button',
    sender,
    data,
    callbackQueryId: callbackQuery.id,
    messageId: message.message_id,
  };
};

const toTelegramUpdate = ({
  update_id: updateId,
  message,
  callback_query: callbackQuery,
}: RawUpdate): TelegramUpdate => {
  if (message !== undefined) {
    return fromMessage({ updateId, message });
  }

  if (callbackQuery !== undefined) {
    return fromCallbackQuery({ updateId, callbackQuery });
  }

  return { updateId, kind: 'other', sender: null };
};

export const GetUpdatesResultSchema = z.array(RawUpdateSchema.transform(toTelegramUpdate));
