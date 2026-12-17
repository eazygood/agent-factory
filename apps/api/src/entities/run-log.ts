// Best-effort by contract: none of these throws or rejects, whatever the disk does.
export type RunLog = {
  addSecret: (value: string) => void;
  write: (line: string) => void;
  // Scrubs a text with the secrets known now, for text that leaves the log, such as a prompt.
  redact: (text: string) => string;
  close: () => Promise<void>;
};
