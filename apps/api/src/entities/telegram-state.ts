export type TelegramState = {
  selectedRepoId: number | null;
  // The newest event the bot has already told the owner about; null until the bot first starts.
  notifiedEventId: number | null;
};

export type TelegramStatePatch = {
  selectedRepoId?: number;
  notifiedEventId?: number;
};
