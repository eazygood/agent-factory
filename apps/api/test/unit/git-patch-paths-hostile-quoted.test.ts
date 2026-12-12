import { describeAgainstRealGit, patchOf, type HostilePatch } from '../support/hostile-patches.ts';
import { useGitSandbox } from '../support/git-fixtures.ts';

const sandbox = useGitSandbox();

const MODE_CHANGE = ['old mode 100644', 'new mode 100755'];
const DELETE_EMPTY = ['deleted file mode 100644', 'index e69de29..0000000'];
const CREATE_EMPTY = ['new file mode 100644', 'index 0000000..e69de29'];

// Git takes the first quote after the first name as the start of the second name, and wants only
// one thing before it: whitespace right after a copy of that name. What sits between the two
// names, or around the quote, is free, so a header that carries the only name can hide behind it.
const JUNK_BEFORE_THE_QUOTE: HostilePatch[] = [
  {
    name: 'a carriage return before the quote, mode change',
    patch: patchOf('diff --git a/.github/run.sh\r"b/.github/run.sh"', ...MODE_CHANGE),
    staged: ['.github/run.sh'],
  },
  {
    name: 'two carriage returns before the quote, mode change',
    patch: patchOf('diff --git a/.github/run.sh\r\r"b/.github/run.sh"', ...MODE_CHANGE),
    staged: ['.github/run.sh'],
  },
  {
    name: 'a carriage return before the quote, empty file deleted',
    patch: patchOf('diff --git a/.github/empty\r"b/.github/empty"', ...DELETE_EMPTY),
    staged: ['.github/empty'],
  },
  {
    name: 'a carriage return before the quote, empty file created',
    patch: patchOf('diff --git a/.github/newf\r"b/.github/newf"', ...CREATE_EMPTY),
    staged: ['.github/newf'],
  },
  {
    name: 'words and a quote with no space in front of it',
    patch: patchOf('diff --git a/.github/run.sh junk junk2"b/.github/run.sh"', ...MODE_CHANGE),
    staged: ['.github/run.sh'],
  },
  {
    name: 'a name with a space, junk glued to the quote',
    patch: patchOf('diff --git a/.github/my file junk"b/.github/my file"', ...MODE_CHANGE),
    staged: ['.github/my file'],
  },
  {
    name: 'a name with a space, several junk words glued to the quote',
    patch: patchOf('diff --git a/.github/my file x y z"b/.github/my file"', ...MODE_CHANGE),
    staged: ['.github/my file'],
  },
  {
    name: 'a name with a space, a carriage return before the quote',
    patch: patchOf('diff --git a/.github/my file\r"b/.github/my file"', ...MODE_CHANGE),
    staged: ['.github/my file'],
  },
  {
    name: 'a quote that opens after a vertical tab',
    patch: patchOf('diff --git ./emptyroot \v"./emptyroot" ', ...MODE_CHANGE),
    staged: ['emptyroot'],
  },
  {
    name: 'an escaped second name, a carriage return before it and a tab after it',
    patch: patchOf('diff --git x/.github/empty\r"y/\\056github/empty"\t', ...MODE_CHANGE),
    staged: ['.github/empty'],
  },
  {
    name: 'an escaped second name for a path with a space, two carriage returns around it',
    patch: patchOf('diff --git x/.github/my file\r\r"y/\\056github/my\\040file"\r', ...MODE_CHANGE),
    staged: ['.github/my file'],
  },
  {
    name: 'an escaped second name, empty file created, a space and a carriage return before it',
    patch: patchOf('diff --git .github/my file \r"\\056github/my\\040file"', ...CREATE_EMPTY),
    staged: ['my file'],
  },
  {
    name: 'a quote inside the first path component, before the name starts',
    patch: patchOf('diff --git x"y/.github/run.sh "z/.github/run.sh"', ...MODE_CHANGE),
    staged: ['.github/run.sh'],
  },
];

const SPACE_AFTER_A_QUOTED_FIRST_NAME: HostilePatch[] = [
  {
    name: 'a carriage return between two quoted names',
    patch: patchOf('diff --git "a/.github/run.sh"\r"b/.github/run.sh"', ...MODE_CHANGE),
    staged: ['.github/run.sh'],
  },
  {
    name: 'no space at all between two quoted names',
    patch: patchOf('diff --git "a/.github/run.sh""b/.github/run.sh"', ...MODE_CHANGE),
    staged: ['.github/run.sh'],
  },
  {
    name: 'an escaped path with a carriage return between two quoted names',
    patch: patchOf('diff --git "a/\\056github/empty"\r"b/\\056github/empty"', ...DELETE_EMPTY),
    staged: ['.github/empty'],
  },
];

describeAgainstRealGit({
  title: 'junk between an unquoted first name and a quoted second name',
  rows: JUNK_BEFORE_THE_QUOTE,
  sandbox,
});
describeAgainstRealGit({
  title: 'whitespace after a quoted first name',
  rows: SPACE_AFTER_A_QUOTED_FIRST_NAME,
  sandbox,
});
