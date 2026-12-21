import type { TelegramButton, TelegramPort } from '../../src/entities/telegram.ts';

export type SentTelegramMessage = { chatId: number; text: string; buttons?: TelegramButton[][] };

// Records what the bot said, in order, without any network. A failure is consumed by the next
// call of its kind only, so a test can break one update and see the next one handled.
export const createFakeTelegramPort = () => {
  const sent: SentTelegramMessage[] = [];
  const answered: { callbackQueryId: string; text?: string }[] = [];
  const removed: { chatId: number; messageId: number }[] = [];
  const pendingAnswerFailures: Error[] = [];
  const pendingSendFailures: Error[] = [];
  const pendingRemoveFailures: Error[] = [];

  const telegram: TelegramPort = {
    getUpdates: () => Promise.resolve([]),
    sendMessage: (input) => {
      const failure = pendingSendFailures.shift();

      if (failure) {
        return Promise.reject(failure);
      }

      sent.push(input);

      return Promise.resolve();
    },
    answerButton: (input) => {
      const failure = pendingAnswerFailures.shift();

      if (failure) {
        return Promise.reject(failure);
      }

      answered.push(input);

      return Promise.resolve();
    },
    removeButtons: (input) => {
      const failure = pendingRemoveFailures.shift();

      if (failure) {
        return Promise.reject(failure);
      }

      removed.push(input);

      return Promise.resolve();
    },
  };

  const failNextAnswer = ({ error }: { error: Error }): void => {
    pendingAnswerFailures.push(error);
  };

  const failNextSend = ({ error }: { error: Error }): void => {
    pendingSendFailures.push(error);
  };

  const failNextRemoveButtons = ({ error }: { error: Error }): void => {
    pendingRemoveFailures.push(error);
  };

  return { telegram, sent, answered, removed, failNextAnswer, failNextSend, failNextRemoveButtons };
};

export type FakeTelegramPort = ReturnType<typeof createFakeTelegramPort>;
