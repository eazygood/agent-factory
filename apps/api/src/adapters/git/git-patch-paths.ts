import { headerNames } from './git-patch-header.ts';
import { readName, readPathLineNames, withoutPrefix } from './git-patch-names.ts';

const DIFF_HEADER = 'diff --git ';
const PATH_LINES = ['--- ', '+++ '];
// apply.c reads "rename old/new" as "rename from/to". It has no such spelling for a copy.
const RENAME_COPY_LINES = [
  'rename from ',
  'rename to ',
  'rename old ',
  'rename new ',
  'copy from ',
  'copy to ',
];
const DEV_NULL = /^\/dev\/null(?:[ \t\r]|$)/;

const namesOf = ({ line, stripPrefix }: { line: string; stripPrefix: boolean }): string[] => {
  if (line.startsWith(DIFF_HEADER)) {
    return headerNames({ rest: line.slice(DIFF_HEADER.length), stripPrefix });
  }

  const renameOrCopy = RENAME_COPY_LINES.find((prefix) => line.startsWith(prefix));

  if (renameOrCopy !== undefined) {
    return [readName({ text: line.slice(renameOrCopy.length), endsAtTab: false })];
  }

  const pathLine = PATH_LINES.find((prefix) => line.startsWith(prefix));

  if (pathLine === undefined) {
    return [];
  }

  return readPathLineNames({ text: line.slice(pathLine.length) })
    .filter((path) => !DEV_NULL.test(path))
    .map((path) => withoutPrefix({ path, stripPrefix }));
};

// Before it knows -p, git guesses it from a patch without "diff --git" headers whose names hold
// no slash, and reads every later header with that depth: not one component is stripped.
const mayDropNoPrefix = ({ lines }: { lines: string[] }): boolean =>
  lines.some((line) => {
    const pathLine = PATH_LINES.find((prefix) => line.startsWith(prefix));

    if (pathLine === undefined) {
      return false;
    }

    return readPathLineNames({ text: line.slice(pathLine.length) }).some(
      (path) => !DEV_NULL.test(path) && !path.includes('/'),
    );
  });

// Every path a patch can touch, on both sides of a rename, copy, deletion or mode change, spelled
// as the patch spells it ("//" and a trailing "\r" are the caller's to drop). It reads every line,
// so a look-alike header only adds a path (a stricter guard) and no real header is skipped.
export const exportPatchPaths = ({ patch }: { patch: string }): string[] => {
  const lines = patch.split('\n');
  const stripModes = mayDropNoPrefix({ lines }) ? [true, false] : [true];
  const paths = new Set<string>();

  for (const stripPrefix of stripModes) {
    for (const line of lines) {
      namesOf({ line, stripPrefix }).forEach((path) => paths.add(path));
    }
  }

  paths.delete('');

  return [...paths];
};
