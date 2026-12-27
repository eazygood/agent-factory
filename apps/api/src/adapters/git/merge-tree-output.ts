// Parses `git merge-tree --write-tree -z` output: the tree, one "<mode> <id> <stage>\t<path>"
// entry per side of each conflicted path, an empty field, then git's messages as
// "<number of paths>, paths..., type, text".
const ENTRY = /^(\d+) \S+ ([123])\t(.*)$/su;
const REGULAR_FILE_MODES = new Set(['100644', '100755']);
// The one kind of conflict that leaves markers. Git reports every other kind under its own type,
// some of which list no entry at all.
const TEXT_CONFLICT_TYPE = 'CONFLICT (contents)';
const CONFLICT_PREFIX = 'CONFLICT';

export type Stages = { [stage: string]: string | undefined };

const messageTypes = (fields: string[]): string[] => {
  const types: string[] = [];

  for (let at = 0; at < fields.length; at += Number(fields[at]) + 3) {
    types.push(fields[at + Number(fields[at]) + 1] ?? '');
  }

  return types;
};

export const parseMergeTree = ({ output }: { output: string }) => {
  const [tree = '', ...rest] = output.split('\0').slice(0, -1);
  const separator = rest.indexOf('');
  const end = separator === -1 ? rest.length : separator;
  // Each conflicted path with the mode of every stage it has.
  const conflicts = new Map<string, Stages>();

  for (const entry of rest.slice(0, end)) {
    const [, mode = '', stage = '', path = ''] = ENTRY.exec(entry) ?? [];

    conflicts.set(path, { ...conflicts.get(path), [stage]: mode });
  }

  const hasUnmarkableConflict = messageTypes(rest.slice(end + 1)).some(
    (type) => type.startsWith(CONFLICT_PREFIX) && type !== TEXT_CONFLICT_TYPE,
  );

  return { tree, conflicts, hasUnmarkableConflict };
};

// Whether both sides are files of one mode, so that markers in the file can show the whole conflict.
export const canHoldMarkers = ({ stages }: { stages: Stages }): boolean =>
  REGULAR_FILE_MODES.has(stages['2'] ?? '') && stages['2'] === stages['3'];
