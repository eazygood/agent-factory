import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach } from 'vitest';

const SCRIPT = join(import.meta.dirname, '../../../../docker/agent-watchdog.sh');
const BUMP_INTERVAL_MS = 500;

export const KILLED_EXIT_CODE = 137;
export const USAGE_EXIT_CODE = 2;
export const LONG_SLEEP = ['sleep', '30'];
export const STALE_SECONDS = 2;
export const HARD_LIMIT_SECONDS = 30;
export const MS_PER_SECOND = 1_000;
// The command's first word on stderr: the watchdog's ticks count from about this moment.
export const STARTED_MARKER = 'started';
export const TEST_TIMEOUT_MS = 20_000;

export type WatchdogRun = { exitCode: number | null; elapsedMs: number; stderr: string };

type WatchdogInput = {
  stale?: number;
  hard?: number;
  command?: string[];
  args?: string[];
  // Called once, when the command has announced itself with STARTED_MARKER.
  onStarted?: () => void;
  // Written to the watchdog's stdin; without it stdin is closed from the start.
  stdin?: string;
};

// Each test gets its own alive file. Whatever a test leaves running, a timeout included, is
// killed afterwards, with the process group the watchdog started.
export const useWatchdogHarness = () => {
  let directory = '';
  let aliveFile = '';
  let timers: NodeJS.Timeout[] = [];
  let children: ChildProcess[] = [];

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'agent-watchdog-'));
    aliveFile = join(directory, 'alive');
    timers = [];
    children = [];
  });

  afterEach(() => {
    timers.forEach((timer) => {
      clearInterval(timer);
      clearTimeout(timer);
    });
    children.forEach(({ pid }) => {
      if (pid === undefined) {
        return;
      }

      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        // Nothing of the group is left.
      }
    });
    rmSync(directory, { recursive: true, force: true });
  });

  const bumpEvery500Ms = (): void => {
    let counter = 0;

    writeFileSync(aliveFile, `${counter}\n`);
    timers.push(
      setInterval(() => {
        counter += 1;
        writeFileSync(aliveFile, `${counter}\n`);
      }, BUMP_INTERVAL_MS),
    );
  };

  const after = ({ ms, action }: { ms: number; action: () => void }): void => {
    timers.push(setTimeout(action, ms));
  };

  const watchdog = ({
    stale = STALE_SECONDS,
    hard = HARD_LIMIT_SECONDS,
    command = LONG_SLEEP,
    args,
    onStarted,
    stdin,
  }: WatchdogInput = {}): Promise<WatchdogRun> =>
    new Promise((resolve, reject) => {
      const started = Date.now();
      // Detached: its own process group, so a hung command can be killed with all it started.
      const child = spawn(
        'sh',
        [SCRIPT, ...(args ?? [String(stale), String(hard), aliveFile, '--', ...command])],
        { stdio: ['pipe', 'ignore', 'pipe'], detached: true },
      );
      let stderr = '';
      let announced = false;

      children.push(child);
      child.stdin.end(stdin);
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();

        if (!announced && stderr.includes(STARTED_MARKER)) {
          announced = true;
          onStarted?.();
        }
      });
      child.once('error', reject);
      child.once('close', (exitCode) => {
        resolve({ exitCode, elapsedMs: Date.now() - started, stderr });
      });
    });

  return {
    get aliveFile(): string {
      return aliveFile;
    },
    bumpEvery500Ms,
    after,
    watchdog,
  };
};
