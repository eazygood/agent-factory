import type { TelegramContext } from '../../entities/telegram.ts';
import { errorNameOf } from './error-name.ts';

// Cosmetic: the work behind the press is already done or decided, so a Telegram failure here
// must not turn it into "Something went wrong". The log gets the class name only.
export const removeButtonsQuietly = async ({
  ctx,
  chatId,
  messageId,
  logFields,
}: {
  ctx: TelegramContext;
  chatId: number;
  messageId: number;
  logFields: Record<string, number>;
}): Promise<void> => {
  try {
    await ctx.telegram.removeButtons({ chatId, messageId });
  } catch (error) {
    ctx.log.warn({ ...logFields, errorName: errorNameOf({ error }) }, 'buttons not removed');
  }
};
