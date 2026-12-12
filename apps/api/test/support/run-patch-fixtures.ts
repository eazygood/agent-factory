const lines = (...rows: string[]): string => `${rows.join('\n')}\n`;

export const EDIT_PATCH = lines(
  'diff --git a/src/map-limit.ts b/src/map-limit.ts',
  'index 1111111..2222222 100644',
  '--- a/src/map-limit.ts',
  '+++ b/src/map-limit.ts',
  '@@ -1 +1 @@',
  '-export const a = 1;',
  '+export const a = 2;',
);

// A rename out of .github/ names the protected directory only on its old side.
export const RENAME_OUT_OF_GITHUB_PATCH = lines(
  'diff --git a/.github/a.yml b/a.yml',
  'similarity index 100%',
  'rename from .github/a.yml',
  'rename to a.yml',
);

export const EDIT_UNDER_UPPERCASE_GITHUB_PATCH = lines(
  'diff --git a/.GitHub/workflows/ci.yml b/.GitHub/workflows/ci.yml',
  'index 1111111..2222222 100644',
  '--- a/.GitHub/workflows/ci.yml',
  '+++ b/.GitHub/workflows/ci.yml',
  '@@ -1 +1 @@',
  '-on: push',
  '+on: pull_request',
);
