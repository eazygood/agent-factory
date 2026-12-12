import { useGitSandbox } from '../support/git-fixtures.ts';
import { describeAgainstRealGit, patchOf, type HostilePatch } from '../support/hostile-patches.ts';

const sandbox = useGitSandbox();

const MODE_CHANGE = ['old mode 100644', 'new mode 100755'];
const CI_EDIT = ['@@ -1 +1 @@', '-name: ci', '+name: pwn'];
const CI = '.github/workflows/ci.yml';
const STAMP = '2020-01-01 00:00:00.000000000 +0000';

const create = ({ name }: { name: string }): string =>
  patchOf('--- /dev/null', `+++ ${name}`, '@@ -0,0 +1 @@', '+z');

// git guesses -p from a traditional chunk whose names hold no slash and then reads every later
// "diff --git" header with that depth: no leading component is stripped from them.
const PREFIX_GUESS: HostilePatch[] = [
  {
    name: 'a chunk with slash-free names, then git headers with no prefix',
    patch: patchOf(
      '--- foo',
      '+++ foo',
      '@@ -1 +1 @@',
      '-x',
      '+y',
      'diff --git .github/run.sh .github/run.sh',
      ...MODE_CHANGE,
    ),
    staged: ['foo', '.github/run.sh'],
  },
  {
    name: 'a chunk that creates a slash-free name, then bare directory names',
    patch: patchOf(
      '--- /dev/null',
      '+++ newf',
      '@@ -0,0 +1 @@',
      '+y',
      `--- ${CI}`,
      `+++ ${CI}`,
      ...CI_EDIT,
    ),
    staged: ['newf', CI],
  },
  {
    name: 'a harmless git header before the real one',
    patch: patchOf(
      'diff --git a/docs/guide.md b/docs/guide.md',
      ...MODE_CHANGE,
      'diff --git a/.github/run.sh b/.github/run.sh',
      ...MODE_CHANGE,
    ),
    staged: ['docs/guide.md', '.github/run.sh'],
  },
];

// A timestamp ends the name on a plain ---/+++ line, so a tab before it belongs to the name:
// "a<TAB>b/" is one leading component and -p1 removes all of it.
const TIMESTAMPS: HostilePatch[] = [
  {
    name: 'a tab inside the first component, then a tab and a timestamp',
    patch: create({ name: `a\tb/.github/x.yml\t${STAMP}` }),
    staged: ['.github/x.yml'],
  },
  {
    name: 'the same on both lines of a modification',
    patch: patchOf(`--- a\tb/${CI}\t${STAMP}`, `+++ a\tb/${CI}\t${STAMP}`, ...CI_EDIT),
    staged: [CI],
  },
  {
    name: 'a space before the timestamp instead of a tab',
    patch: create({ name: `a\tb/.github/x.yml ${STAMP}` }),
    staged: ['.github/x.yml'],
  },
  {
    name: 'two tabs before the timestamp, one of them part of the name',
    patch: create({ name: `a\tb/.github/x.yml\t\t${STAMP}` }),
    staged: ['.github/x.yml\t'],
  },
  {
    name: 'no timestamp, so the name ends at the first tab',
    patch: create({ name: 'a\tb/.github/x.yml' }),
    staged: ['a'],
  },
];

// Up to a timestamp git takes every character for the name, a carriage return too, so "a<CR>/"
// is one leading component. Without a timestamp it ends the name at the CR and refuses the patch.
const CARRIAGE_RETURNS: HostilePatch[] = [
  {
    name: 'a carriage return in the first component of a deleted name, then a tab and a timestamp',
    patch: patchOf(`--- a\r/${CI}\t${STAMP}`, '+++ /dev/null', '@@ -1 +0,0 @@', '-name: ci'),
    staged: [CI],
  },
  {
    name: 'the same with a space before the timestamp',
    patch: patchOf(`--- a\r/${CI} ${STAMP}`, '+++ /dev/null', '@@ -1 +0,0 @@', '-name: ci'),
    staged: [CI],
  },
  {
    name: 'two carriage returns',
    patch: patchOf(`--- a\r\r/${CI}\t${STAMP}`, '+++ /dev/null', '@@ -1 +0,0 @@', '-name: ci'),
    staged: [CI],
  },
  {
    name: 'the same on both lines of a modification',
    patch: patchOf(`--- a\r/${CI}\t${STAMP}`, `+++ b\r/${CI}\t${STAMP}`, ...CI_EDIT),
    staged: [CI],
  },
  {
    name: 'a carriage return in the first component of a created name',
    patch: create({ name: `b\r/.github/x.yml\t${STAMP}` }),
    staged: ['.github/x.yml'],
  },
];

// Git drops every space between the name and the timestamp, so "x.yml<SP><SP>stamp" names "x.yml".
const SPACES_BEFORE_THE_TIMESTAMP: HostilePatch[] = [
  {
    name: 'two spaces before the timestamp on both lines of a modification',
    patch: patchOf(`--- a/${CI}  ${STAMP}`, `+++ b/${CI}  ${STAMP}`, ...CI_EDIT),
    staged: [CI],
  },
  {
    name: 'three spaces before the timestamp of a deleted name',
    patch: patchOf(`--- a/${CI}   ${STAMP}`, '+++ /dev/null', '@@ -1 +0,0 @@', '-name: ci'),
    staged: [CI],
  },
  {
    name: 'two spaces before the timestamp of a created name, no leading component',
    patch: patchOf(
      '--- foo',
      '+++ foo',
      '@@ -1 +1 @@',
      '-x',
      '+y',
      '--- /dev/null',
      `+++ .github/x.yml  ${STAMP}`,
      '@@ -0,0 +1 @@',
      '+z',
    ),
    staged: ['foo', '.github/x.yml'],
  },
];

describeAgainstRealGit({ title: 'the -p guess and several headers', rows: PREFIX_GUESS, sandbox });
describeAgainstRealGit({ title: 'tabs and timestamps in a plain diff', rows: TIMESTAMPS, sandbox });
describeAgainstRealGit({
  title: 'carriage returns in a timestamped name',
  rows: CARRIAGE_RETURNS,
  sandbox,
});
describeAgainstRealGit({
  title: 'spaces before a timestamp',
  rows: SPACES_BEFORE_THE_TIMESTAMP,
  sandbox,
});
