import { describe, expect, it } from 'vitest';

import { EventTypeSchema } from '../src/index.ts';

const REPAIR_LOOP_EVENT_TYPES = [
  'agent_session_started',
  'agent_session_ended',
  'run_requeued',
  'pull_request_updated',
  'pull_request_reopened',
];

describe('EventTypeSchema', () => {
  it.each(REPAIR_LOOP_EVENT_TYPES)('accepts %s', (type) => {
    expect(EventTypeSchema.parse(type)).toBe(type);
  });

  it('still rejects a type it does not know', () => {
    expect(EventTypeSchema.safeParse('agent_session_paused').success).toBe(false);
  });
});
