const GITHUB_DIR = '.github';
const CURRENT_SEGMENT = '.';
const PARENT_SEGMENT = '..';
// `\` is not a git separator, but a path that spells it must not slip past a check that
// would see it as one on another platform.
const SEPARATOR = /[/\\]/;
const TRAILING_CARRIAGE_RETURNS = /\r+$/;

// Strips a trailing `\r` and drops empty and `.` segments, so `.github//x`, `./.github/x` and
// `.github/x\r` all start with the same segment. A `..` segment is kept: resolving it would turn
// `.github/../x` into a miss, and a gate that fails closed must never refuse less.
const segmentsOf = ({ path }: { path: string }): string[] =>
  path
    .split(SEPARATOR)
    .map((segment) => segment.replace(TRAILING_CARRIAGE_RETURNS, ''))
    .filter((segment) => segment !== '' && segment !== CURRENT_SEGMENT);

// git never lets a path hold a `..` segment, so one is a refusal whatever surrounds it.
const isGithubDirPath = ({ path }: { path: string }): boolean => {
  const segments = segmentsOf({ path });

  if (segments.includes(PARENT_SEGMENT)) {
    return true;
  }

  const [first] = segments;

  return first !== undefined && first.toLowerCase() === GITHUB_DIR;
};

// Only the first segment counts (`a/.github/x` is an ordinary directory), compared without case
// because the pushed branch lands on checkouts that ignore it. Both sides of a rename must be in
// `paths`: the guard has no notion of a rename.
export const touchesGithubDir = ({ paths }: { paths: readonly string[] }): boolean =>
  paths.some((path) => isGithubDirPath({ path }));
