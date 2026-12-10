import { describe, expect, it } from 'vitest';

import { AgentNameSchema } from '../../src/routes/schemas/agent-name-schema.ts';
import { IntakeBodySchema } from '../../src/routes/schemas/intake-schemas.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';

const AGENT_NAME_MAX_LENGTH = 32;

describe('AgentNameSchema', () => {
  it.each(['claude-code', 'a', 'a'.repeat(AGENT_NAME_MAX_LENGTH)])('accepts %s', (name) => {
    expect(AgentNameSchema.safeParse(name).success).toBe(true);
  });

  it.each([
    ['an empty name', ''],
    ['the reserved simulated name', 'simulated'],
    ['the reserved headless name', 'claude-headless'],
    ['an uppercase name', 'Claude'],
    ['a name with a space', 'claude code'],
    ['a name starting with a digit', '1abc'],
    ['a name past the column length', 'a'.repeat(AGENT_NAME_MAX_LENGTH + 1)],
    ['a name with a NUL character', 'claude\u0000code'],
  ])('rejects %s', (_label, name) => {
    expect(AgentNameSchema.safeParse(name).success).toBe(false);
  });
});

describe('IntakeBodySchema agent', () => {
  it('accepts a body without an agent and with a reserved agent', () => {
    expect(IntakeBodySchema.safeParse(sampleIntake()).success).toBe(true);
    expect(IntakeBodySchema.safeParse({ ...sampleIntake(), agent: 'claude-code' }).success).toBe(
      true,
    );
  });

  it.each(['simulated', 'claude-headless'])(
    'rejects an intake that reserves the run for the reserved agent %s',
    (agent) => {
      expect(IntakeBodySchema.safeParse({ ...sampleIntake(), agent }).success).toBe(false);
    },
  );
});
