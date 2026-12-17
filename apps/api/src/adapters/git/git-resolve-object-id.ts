import type { CallLimits } from '../../entities/run-ports.ts';
import { localLimits } from './git-call-inputs.ts';
import type { GitRunner } from './git-runner.ts';

export const resolveObjectId = async ({
  git,
  dir,
  revision,
  limits,
}: {
  git: GitRunner;
  dir: string;
  revision: string;
  limits: CallLimits;
}): Promise<string> => {
  const objectId = await git({
    subcommand: 'rev-parse',
    args: ['--verify', revision],
    cwd: dir,
    ...localLimits(limits),
  });

  return objectId.trim();
};
