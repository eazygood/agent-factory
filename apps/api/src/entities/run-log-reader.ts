import type { Readable } from 'node:stream';

// Null means there is nothing to serve: the file is gone, is not a plain file, or lies outside
// the workspaces directory. It never throws for those, so the caller answers 404 before it
// sends a header.
export type RunLogReaderPort = {
  open: (input: { logPath: string }) => Promise<Readable | null>;
};
