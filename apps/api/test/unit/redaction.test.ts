import { describe, expect, it } from 'vitest';

import { redact } from '../../src/entities/redaction.ts';

const REDACTED = '[REDACTED]';

describe('redact patterns', () => {
  it.each([
    ['an Anthropic key', 'sk-ant-api03-AbC_dEf-123'],
    ['a GitHub personal access token', 'ghp_AbCdEf0123456789'],
    ['a GitHub OAuth token', 'gho_AbCdEf0123456789'],
    ['a GitHub user-to-server token', 'ghu_AbCdEf0123456789'],
    ['a GitHub installation token', 'ghs_AbCdEf0123456789'],
    ['a GitHub refresh token', 'ghr_AbCdEf0123456789'],
    ['a fine-grained GitHub token', 'github_pat_11ABCDEF0_AbCdEf0123456789'],
  ])('replaces %s with no secret registered', (_name, token) => {
    expect(redact({ text: `token=${token} done`, secrets: [] })).toBe(`token=${REDACTED} done`);
  });

  it('replaces every occurrence, across kinds, in one text', () => {
    const text = 'a sk-ant-one b ghp_two c github_pat_three d sk-ant-four';

    expect(redact({ text, secrets: [] })).toBe(
      `a ${REDACTED} b ${REDACTED} c ${REDACTED} d ${REDACTED}`,
    );
  });

  it('keeps the characters that follow the token', () => {
    expect(redact({ text: '(ghp_abc123) "sk-ant-x1".', secrets: [] })).toBe(
      `(${REDACTED}) "${REDACTED}".`,
    );
  });

  it('leaves text that merely resembles a token alone', () => {
    const text = 'sk-other-1 ghx_abc ghp- github_pat gh_p_x';

    expect(redact({ text, secrets: [] })).toBe(text);
  });
});

describe('redact exact secrets', () => {
  it('replaces a secret that matches no pattern', () => {
    const text = 'password is hunter2-and-more, again hunter2-and-more';

    expect(redact({ text, secrets: ['hunter2-and-more'] })).toBe(
      `password is ${REDACTED}, again ${REDACTED}`,
    );
  });

  it('replaces the longest secret first when one contains another', () => {
    const text = 'key=abcdef end';

    expect(redact({ text, secrets: ['abc', 'abcdef'] })).toBe(`key=${REDACTED} end`);
    expect(redact({ text, secrets: ['abcdef', 'abc'] })).toBe(`key=${REDACTED} end`);
  });

  it('leaves nothing of a secret that overlaps another one', () => {
    expect(redact({ text: 'x-abcdef-y', secrets: ['abcd', 'cdef'] })).toBe(`x-${REDACTED}-y`);
  });

  it('leaves nothing of a secret that overlaps itself', () => {
    expect(redact({ text: 'aaa', secrets: ['aa'] })).toBe(REDACTED);
  });

  it('redacts the whole token when a registered secret is only its prefix', () => {
    expect(redact({ text: 'ghp_abcdef', secrets: ['ghp_abc'] })).toBe(REDACTED);
  });

  it('ignores an empty secret instead of redacting every gap', () => {
    expect(redact({ text: 'plain text', secrets: [''] })).toBe('plain text');
  });

  it('ignores a whitespace-only secret instead of redacting every space', () => {
    expect(redact({ text: 'plain  text\n', secrets: [' ', '\n', ' \t'] })).toBe('plain  text\n');
  });

  it('still applies the other secrets when one is empty', () => {
    expect(redact({ text: 'a hunter2 b', secrets: ['', 'hunter2'] })).toBe(`a ${REDACTED} b`);
  });

  it('matches a secret literally, not as a regular expression', () => {
    const secret = 'a.b*c+d?(e)[f]{1}|^$\\';
    const text = `before ${secret} after axbbbcd`;

    expect(redact({ text, secrets: [secret] })).toBe(`before ${REDACTED} after axbbbcd`);
  });

  it('does not let a regex-shaped secret match other text', () => {
    expect(redact({ text: 'abc and a.c', secrets: ['a.c'] })).toBe(`abc and ${REDACTED}`);
  });

  it('replaces a secret that was given with a trailing newline', () => {
    expect(redact({ text: 'got tok-123 here', secrets: ['tok-123\n'] })).toBe(
      `got ${REDACTED} here`,
    );
  });

  it('replaces a multi-line secret that appears whole in the text', () => {
    const pem = '-----BEGIN KEY-----\nAAAA\nBBBB\n-----END KEY-----';

    expect(redact({ text: `key:\n${pem}\nafter`, secrets: [pem] })).toBe(
      `key:\n${REDACTED}\nafter`,
    );
  });
});

describe('redact idempotence', () => {
  it('returns already-redacted text unchanged', () => {
    const text = `a ${REDACTED} b ${REDACTED}${REDACTED}`;

    expect(redact({ text, secrets: ['hunter2'] })).toBe(text);
  });

  it('gives the same result when applied twice', () => {
    const secrets = ['hunter2', 'ACT'];
    const once = redact({ text: 'hunter2 ghp_x1 sk-ant-y ACT', secrets });

    expect(redact({ text: once, secrets })).toBe(once);
  });
});
