import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import {
  isRetryableAgentFailure,
  sessionEndedMessage,
  sessionStartedMessage,
} from '../../src/entities/session-policy.ts';

describe('sessionStartedMessage', () => {
  it.each([
    [1, 'first', 'Agent session 1'],
    [2, 'repair', 'Agent session 2 · repair after a failed check'],
    [2, 'retry', 'Agent session 2 · retry after an agent failure'],
    [3, 'restart', 'Agent session 3 · restart after the worker stopped'],
  ] as const)('words session %i of kind %s', (sessionNumber, kind, expected) => {
    expect(sessionStartedMessage({ sessionNumber, kind })).toBe(expected);
  });
});

describe('sessionEndedMessage', () => {
  it('names the session and the fixed failure text', () => {
    expect(sessionEndedMessage({ sessionNumber: 1, failure: RUN_FAILURES.nothingChanged })).toBe(
      'Agent session 1 ended: The agent changed nothing',
    );
  });
});

describe('failure texts', () => {
  it('words the three failures a retry or a publish can end in', () => {
    expect(RUN_FAILURES.gaveUp).toBe('Gave up after 3 agent sessions');
    expect(RUN_FAILURES.foreignCommits).toBe("The branch has commits the factory didn't make");
    expect(RUN_FAILURES.issueClosed).toBe('The issue is closed on GitHub');
  });
});

describe('isRetryableAgentFailure', () => {
  it.each([RUN_FAILURES.agentError, RUN_FAILURES.agentLimit, RUN_FAILURES.nothingChanged])(
    'retries after "%s"',
    (failure) => {
      expect(isRetryableAgentFailure({ failure })).toBe(true);
    },
  );

  it.each([
    RUN_FAILURES.githubDirChanged,
    RUN_FAILURES.cloneFailed,
    RUN_FAILURES.noChecks,
    RUN_FAILURES.checkNotRun({ name: 'lint' }),
    RUN_FAILURES.stoppedByOperator,
    RUN_FAILURES.publishFailed,
  ])('does not retry after "%s"', (failure) => {
    expect(isRetryableAgentFailure({ failure })).toBe(false);
  });

  it('never recognises a check failure from its text', () => {
    expect(
      isRetryableAgentFailure({
        failure: RUN_FAILURES.checkFailed({ name: 'tests', exitCode: 1 }),
      }),
    ).toBe(false);
    expect(
      isRetryableAgentFailure({ failure: RUN_FAILURES.checkTimedOut({ name: 'tests' }) }),
    ).toBe(false);
  });
});
