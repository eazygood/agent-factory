import { mkdir, open } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { dirname } from 'node:path';

import { redact } from '../entities/redaction.ts';
import { RUN_LOG_FILE_MODE } from '../entities/run-constants.ts';
import type { RunLog } from '../entities/run-log.ts';

const LINE_BREAK = /\r?\n/;

// "a\n" is the line "a", not "a" and a blank one; "a\n\n" is "a" and a blank line.
const toLines = ({ text }: { text: string }): string[] => {
  const lines = text.split(LINE_BREAK);

  if (lines.length > 1 && lines.at(-1) === '') {
    lines.pop();
  }

  return lines;
};

// The log is best-effort: a full or unwritable disk must not fail a run, so every disk step
// swallows its error, and the error text is dropped because it may quote a path or a secret.
export const createRunLog = ({ path }: { path: string }): RunLog => {
  const secrets = new Set<string>();
  let handle: FileHandle | null = null;
  let failed = false;
  let closing: Promise<void> | null = null;
  // Each disk step waits for the one before it, so lines land in the order they were written.
  let queue: Promise<void> = Promise.resolve();

  const redactWithKnownSecrets = ({ text }: { text: string }): string =>
    redact({ text, secrets: [...secrets] });

  const enqueue = ({ task }: { task: () => Promise<void> }): void => {
    queue = queue.then(async () => {
      if (failed) {
        return;
      }

      try {
        await task();
      } catch {
        failed = true;
      }
    });
  };

  enqueue({
    task: async () => {
      await mkdir(dirname(path), { recursive: true });
      handle = await open(path, 'a', RUN_LOG_FILE_MODE);
    },
  });

  return {
    addSecret: (value) => {
      if (value.trim() === '') {
        return;
      }

      secrets.add(value);
    },
    write: (line) => {
      if (closing !== null || failed) {
        return;
      }

      // Redacted now, not when it reaches the disk, with the secrets known at this call.
      const redacted = redactWithKnownSecrets({ text: line });
      const data = toLines({ text: redacted })
        .map((text) => `${text}\n`)
        .join('');

      enqueue({
        task: async () => {
          await handle?.appendFile(data);
        },
      });
    },
    redact: (text) => redactWithKnownSecrets({ text }),
    close: () => {
      closing ??= queue.then(() => handle?.close()).catch(() => undefined);

      return closing;
    },
  };
};
