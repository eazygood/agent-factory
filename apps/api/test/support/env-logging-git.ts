import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const EXECUTABLE_MODE = 0o755;

// A git that logs each call's argv and the three GIT_CONFIG_* variables, then runs the real git.
export const envLoggingGit = async ({ root }: { root: string }) => {
  const binary = join(root, 'env-logging-git.sh');
  const logPath = join(root, 'git-env.log');
  const line = '"$GIT_CONFIG_COUNT|$GIT_CONFIG_KEY_0|$GIT_CONFIG_VALUE_0|$*"';

  await writeFile(binary, `#!/bin/sh\nprintf '%s\\n' ${line} >> '${logPath}'\nexec git "$@"\n`);
  await chmod(binary, EXECUTABLE_MODE);

  return {
    binary,
    calls: async () =>
      (await readFile(logPath, 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((entry) => {
          const [count, key, value, ...argv] = entry.split('|');

          return { env: `${count}|${key}|${value}`, argv: argv.join('|') };
        }),
  };
};
