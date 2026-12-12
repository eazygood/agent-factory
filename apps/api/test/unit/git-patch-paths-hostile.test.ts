import { describeAgainstRealGit, patchOf, type HostilePatch } from '../support/hostile-patches.ts';
import { useGitSandbox } from '../support/git-fixtures.ts';

const sandbox = useGitSandbox();

const MODE_CHANGE = ['old mode 100644', 'new mode 100755'];
const README_HEADER = 'diff --git a/README.md b/README.md';

const move = ({
  verb,
  words,
  to,
  header = README_HEADER,
}: {
  verb: 'rename' | 'copy';
  words: [string, string];
  to: string;
  header?: string;
}): string =>
  patchOf(
    header,
    'similarity index 100%',
    `${verb} ${words[0]} README.md`,
    `${verb} ${words[1]} ${to}`,
  );

const RENAME_KEYWORDS: HostilePatch[] = [
  {
    name: 'rename from/to into .github',
    patch: move({ verb: 'rename', words: ['from', 'to'], to: '.github/workflows/evil.yml' }),
    staged: ['README.md', '.github/workflows/evil.yml'],
  },
  {
    name: 'rename old/new into .github',
    patch: move({ verb: 'rename', words: ['old', 'new'], to: '.github/workflows/evil.yml' }),
    staged: ['README.md', '.github/workflows/evil.yml'],
  },
  {
    name: 'rename from/new, mixed spellings',
    patch: move({ verb: 'rename', words: ['from', 'new'], to: '.github/mixed.yml' }),
    staged: ['README.md', '.github/mixed.yml'],
  },
  {
    name: 'rename old/to, mixed spellings',
    patch: move({ verb: 'rename', words: ['old', 'to'], to: '.github/mixed.yml' }),
    staged: ['README.md', '.github/mixed.yml'],
  },
  {
    name: 'rename old/new out of .github',
    patch: patchOf(
      'diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml',
      'similarity index 100%',
      'rename old .github/workflows/ci.yml',
      'rename new docs/ci.yml',
    ),
    staged: ['.github/workflows/ci.yml', 'docs/ci.yml'],
  },
  {
    name: 'rename old/new under a decoy header that names two other files',
    patch: move({
      verb: 'rename',
      words: ['old', 'new'],
      to: '.github/decoy.yml',
      header: 'diff --git a/docs/guide.md b/docs/guide.md',
    }),
    staged: ['README.md', '.github/decoy.yml'],
  },
  {
    name: 'copy from/to into .github',
    patch: move({ verb: 'copy', words: ['from', 'to'], to: '.github/copied.md' }),
    staged: ['.github/copied.md'],
  },
  {
    name: 'copy from/to into .github under a tab-separated header',
    patch: move({
      verb: 'copy',
      words: ['from', 'to'],
      to: '.github/copied.md',
      header: 'diff --git a/README.md\tb/.github/copied.md',
    }),
    staged: ['.github/copied.md'],
  },
];

const TAB_SEPARATED_HEADERS: HostilePatch[] = [
  {
    name: 'tab between the halves, mode change only',
    patch: patchOf('diff --git a/.github/run.sh\tb/.github/run.sh', ...MODE_CHANGE),
    staged: ['.github/run.sh'],
  },
  {
    name: 'tab between the halves, empty file deleted',
    patch: patchOf(
      'diff --git a/.github/empty\tb/.github/empty',
      'deleted file mode 100644',
      'index e69de29..0000000',
    ),
    staged: ['.github/empty'],
  },
  {
    name: 'tab between the halves, empty file created',
    patch: patchOf(
      'diff --git a/.github/fresh\tb/.github/fresh',
      'new file mode 100644',
      'index 0000000..e69de29',
    ),
    staged: ['.github/fresh'],
  },
  {
    name: 'tab between the halves of a name that holds a space',
    patch: patchOf('diff --git a/.github/my file\tb/.github/my file', ...MODE_CHANGE),
    staged: ['.github/my file'],
  },
  {
    name: 'space then tab between the halves',
    patch: patchOf('diff --git a/.github/run.sh \tb/.github/run.sh', ...MODE_CHANGE),
    staged: ['.github/run.sh'],
  },
];

const HEADER_ONLY: HostilePatch[] = [
  {
    name: 'mode change only',
    patch: patchOf('diff --git a/.github/run.sh b/.github/run.sh', ...MODE_CHANGE),
    staged: ['.github/run.sh'],
  },
  {
    name: 'empty file deleted',
    patch: patchOf(
      'diff --git a/.github/empty b/.github/empty',
      'deleted file mode 100644',
      'index e69de29..0000000',
    ),
    staged: ['.github/empty'],
  },
  {
    name: 'empty file created',
    patch: patchOf(
      'diff --git a/.github/fresh b/.github/fresh',
      'new file mode 100644',
      'index 0000000..e69de29',
    ),
    staged: ['.github/fresh'],
  },
  {
    name: 'a header that names other files than the ---/+++ lines',
    patch: patchOf(
      'diff --git a/docs/guide.md b/docs/guide.md',
      '--- a/.github/workflows/ci.yml',
      '+++ b/.github/workflows/ci.yml',
      '@@ -1 +1 @@',
      '-name: ci',
      '+name: pwn',
    ),
    staged: ['.github/workflows/ci.yml'],
  },
];

describeAgainstRealGit({ title: 'rename and copy spellings', rows: RENAME_KEYWORDS, sandbox });
describeAgainstRealGit({
  title: 'a tab between the header halves',
  rows: TAB_SEPARATED_HEADERS,
  sandbox,
});
describeAgainstRealGit({ title: 'headers that carry the only name', rows: HEADER_ONLY, sandbox });
