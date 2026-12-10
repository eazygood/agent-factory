import { describe, expect, it } from 'vitest';

import {
  ClaimBodySchema,
  FinishBodySchema,
  StepBodySchema,
} from '../../src/routes/schemas/external-run-schemas.ts';

const SESSION_ID_MAX_LENGTH = 64;
const TEXT_MAX_LENGTH = 500;
const EXIT_CODE_MAX = 255;
const VALID_CLAIM = { agent: 'claude-code', sessionId: 'claude-3f9a1c2e' };
const FILE_STEP = { type: 'file_inspected', message: 'Read src/map-limit.ts' };
const CHECK_STEP = { type: 'check_ran', message: 'Ran tests', command: 'pnpm test', exitCode: 0 };

describe('ClaimBodySchema', () => {
  it('accepts an agent name with a session id', () => {
    expect(ClaimBodySchema.safeParse(VALID_CLAIM).success).toBe(true);
  });

  it('accepts a session id of exactly the column length', () => {
    const sessionId = 's'.repeat(SESSION_ID_MAX_LENGTH);

    expect(ClaimBodySchema.safeParse({ ...VALID_CLAIM, sessionId }).success).toBe(true);
  });

  it.each([
    ['the reserved simulated agent', { ...VALID_CLAIM, agent: 'simulated' }],
    ['the reserved headless agent', { ...VALID_CLAIM, agent: 'claude-headless' }],
    ['a missing agent', { sessionId: VALID_CLAIM.sessionId }],
    ['a missing session id', { agent: VALID_CLAIM.agent }],
    ['a session id with a space', { ...VALID_CLAIM, sessionId: 'claude ab12' }],
    ['an empty session id', { ...VALID_CLAIM, sessionId: '' }],
    [
      'a session id past the column length',
      { ...VALID_CLAIM, sessionId: 's'.repeat(SESSION_ID_MAX_LENGTH + 1) },
    ],
  ])('rejects %s', (_label, body) => {
    expect(ClaimBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('StepBodySchema', () => {
  it.each([
    ['a file inspection', FILE_STEP],
    ['a prepared edit', { type: 'edit_prepared', message: 'Keep results in input order' }],
    ['a check', CHECK_STEP],
    ['a check at the largest exit code', { ...CHECK_STEP, exitCode: EXIT_CODE_MAX }],
    ['a message of exactly the limit', { ...FILE_STEP, message: 'm'.repeat(TEXT_MAX_LENGTH) }],
  ])('accepts %s', (_label, body) => {
    expect(StepBodySchema.safeParse(body).success).toBe(true);
  });

  it.each([
    ['the run_finished type', { type: 'run_finished', message: 'Run finished' }],
    ['the run_claimed type', { type: 'run_claimed', message: 'Claimed by someone' }],
    ['an empty message', { ...FILE_STEP, message: '' }],
    ['a message past the limit', { ...FILE_STEP, message: 'm'.repeat(TEXT_MAX_LENGTH + 1) }],
    ['a NUL character in the message', { ...FILE_STEP, message: 'before\u0000after' }],
    ['a check without a command', { type: 'check_ran', message: 'Ran tests', exitCode: 0 }],
    ['a check with an empty command', { ...CHECK_STEP, command: '' }],
    ['a command past the limit', { ...CHECK_STEP, command: 'c'.repeat(TEXT_MAX_LENGTH + 1) }],
    ['a check without an exit code', { ...CHECK_STEP, exitCode: undefined }],
    ['an exit code past the limit', { ...CHECK_STEP, exitCode: EXIT_CODE_MAX + 1 }],
    ['a negative exit code', { ...CHECK_STEP, exitCode: -1 }],
    ['a fractional exit code', { ...CHECK_STEP, exitCode: 1.5 }],
  ])('rejects %s', (_label, body) => {
    expect(StepBodySchema.safeParse(body).success).toBe(false);
  });

  it('drops a client payload so it cannot forge the source', () => {
    const parsed = StepBodySchema.parse({ ...FILE_STEP, payload: { source: 'factory' } });

    expect(parsed).toEqual(FILE_STEP);
  });
});

describe('FinishBodySchema', () => {
  it.each(['succeeded', 'failed'])('accepts %s', (status) => {
    expect(FinishBodySchema.safeParse({ status }).success).toBe(true);
  });

  it.each([{ status: 'cancelled' }, { status: 'running' }, {}])('rejects %j', (body) => {
    expect(FinishBodySchema.safeParse(body).success).toBe(false);
  });
});
