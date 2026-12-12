// Best-effort by contract: none of these throws or rejects, whatever the disk does.
export type RunLog = {
  addSecret: (value: string) => void;
  write: (line: string) => void;
  close: () => Promise<void>;
};
