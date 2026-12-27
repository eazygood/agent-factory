import { execFile, type ExecFileException } from 'node:child_process';

// An empty credential.helper resets the list, so no helper can answer in place of the token.
const HARDENING_CONFIG = ['core.hooksPath=/dev/null', 'core.fsmonitor=false', 'credential.helper='];
// GIT_CONFIG_GLOBAL stops a developer's own config (an insteadOf that sends a clone over ssh with
// their key) from steering a command. This env is spread after process.env, so it wins.
const HARDENING_ENV = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};
// Variables that point git at another repository, index or object store, inject config, or
// swap the programs git runs (ssh, a credential prompt, a proxy, its own helpers). A worker started
// from a git hook inherits the first kind and would run "apply --index" in the hook's repo; a
// developer's shell can set the rest, and they would steer a command that carries the token.
const INHERITED_GIT_VARIABLES = new Set([
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_SSH_COMMAND',
  'GIT_SSH',
  'GIT_ASKPASS',
  'SSH_ASKPASS',
  'GIT_EXEC_PATH',
  'GIT_PROXY_COMMAND',
  'GIT_EXTERNAL_DIFF',
]);
// Output is small by design (a sha, a file list, a warning or two); the cap stops a runaway one.
const GIT_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const KILL_SIGNAL = 'SIGKILL';
const ABORT_CODE = 'ABORT_ERR';

export type GitRun = {
  subcommand: string;
  args?: string[];
  // "key=value" pairs, each passed as -c before the subcommand and so never stored in the repo.
  config?: string[];
  cwd?: string;
  input?: string;
  env?: Record<string, string>;
  // Aborting or timing out kills git; the rejection is the same fixed text as any other failure.
  signal?: AbortSignal | undefined;
  timeoutMs?: number | undefined;
  maxOutputBytes?: number;
  // 'latin1' keeps every byte of stdout, for a caller that must not lose any to decoding.
  encoding?: 'utf8' | 'latin1';
  // Non-zero exit statuses that are an answer, not a failure: they resolve with stdout.
  okExitCodes?: number[];
  // Called when one of them is what happened, for a caller that must know which it was.
  onOkExit?: () => void;
};

export type GitRunner = (run: GitRun) => Promise<string>;

// The failure names the subcommand and the exit status or error code only: git's stderr and the
// command line can carry the Authorization header.
const failure = ({
  subcommand,
  error,
}: {
  subcommand: string;
  error: Pick<ExecFileException, 'code' | 'signal'>;
}): Error => {
  const reason =
    typeof error.code === 'number'
      ? `exit status ${error.code}`
      : (error.code ?? error.signal ?? 'unknown');

  return new Error(`git ${subcommand} failed: ${reason}`);
};

const gitEnvironment = ({ env }: { env: Record<string, string> }): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !INHERITED_GIT_VARIABLES.has(name)),
  ),
  ...HARDENING_ENV,
  ...env,
});

export const runGit = ({
  gitBinary,
  subcommand,
  args = [],
  config = [],
  cwd,
  input,
  env = {},
  signal,
  timeoutMs,
  maxOutputBytes = GIT_MAX_BUFFER_BYTES,
  encoding = 'utf8',
  okExitCodes = [],
  onOkExit,
}: GitRun & { gitBinary: string }): Promise<string> =>
  new Promise((resolve, reject) => {
    // Node would still spawn the process for a signal that is already aborted, then kill it.
    if (signal?.aborted) {
      reject(failure({ subcommand, error: { code: ABORT_CODE } }));
      return;
    }

    const argv = [
      ...[...HARDENING_CONFIG, ...config].flatMap((setting) => ['-c', setting]),
      subcommand,
      ...args,
    ];
    const child = execFile(
      gitBinary,
      argv,
      {
        cwd,
        encoding,
        maxBuffer: maxOutputBytes,
        env: gitEnvironment({ env }),
        signal,
        timeout: timeoutMs,
        killSignal: KILL_SIGNAL,
      },
      (error, stdout) => {
        if (error && !(typeof error.code === 'number' && okExitCodes.includes(error.code))) {
          reject(failure({ subcommand, error }));
          return;
        }

        if (error) {
          onOkExit?.();
        }

        resolve(stdout);
      },
    );

    // git may exit before it has read the patch; the exit status is the error that matters.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(input);
  });
