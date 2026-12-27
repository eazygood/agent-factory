import type { GitRoundPort, MatchingLine } from '../../../entities/git-round-port.ts';
import type { CallLimits } from '../../../entities/run-ports.ts';
import { settle, type Prepared, type RunContext, type Settled } from './context.ts';

const SEPARATOR_START = '=';

const keyOf = ({ path, line }: MatchingLine): string => `${path}\0${line}`;

// True when a file of the resolved tree holds a marker line of this merge that neither parent has
// in that file. The files are read, not the patch: .gitattributes can turn a patch into base85.
export const hasLeftoverMarkers = async ({
  git,
  dir,
  tree,
  ours,
  theirs,
  conflictPaths,
  ...limits
}: {
  git: Pick<GitRoundPort, 'matchingLines'>;
  dir: string;
  tree: string;
  ours: string;
  theirs: string;
  conflictPaths: string[];
} & CallLimits): Promise<boolean> => {
  // The commit ids keep ordinary text from matching; a .gitattributes marker size may make a
  // marker longer than git's seven. A separator carries no id, so it counts only where it can be
  // a leftover, and keeps the "\r" of a CRLF file.
  const pattern = `^((<{7,} ${ours}|>{7,} ${theirs})|={7,}\r?$)`;
  const linesOf = (treeish: string) => git.matchingLines({ dir, treeish, pattern, ...limits });
  const found = (await linesOf(tree)).filter(
    ({ path, line }) => !line.startsWith(SEPARATOR_START) || conflictPaths.includes(path),
  );

  if (found.length === 0) {
    return false;
  }

  const inParents = new Set([...(await linesOf(ours)), ...(await linesOf(theirs))].map(keyOf));

  return found.some((match) => !inParents.has(keyOf(match)));
};

// A run that merged nothing has no markers to find. Read in the check checkout, before any check
// has run there.
export const findLeftoverMarkers = async ({
  ctx,
  prepared,
  tree,
}: {
  ctx: RunContext;
  prepared: Prepared;
  tree: string;
}): Promise<Settled<boolean>> => {
  const { merge, baseCommit: ours, checkCheckoutPath: dir } = prepared;

  if (!merge) {
    return { ok: true, value: false };
  }

  return settle({
    ctx,
    what: 'marker check',
    action: () =>
      hasLeftoverMarkers({
        git: ctx.ports.git,
        dir,
        tree,
        ours,
        theirs: merge.tip,
        conflictPaths: merge.conflictPaths,
        ...ctx.limits,
      }),
  });
};
