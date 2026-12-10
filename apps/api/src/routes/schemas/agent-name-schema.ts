import { z } from 'zod';

import { HEADLESS_AGENT_NAME, SIMULATED_AGENT_NAME } from '../../entities/coding-agent.ts';

const AGENT_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const SIMULATED_RESERVED_MESSAGE = `"${SIMULATED_AGENT_NAME}" is reserved for the built-in worker`;
const HEADLESS_RESERVED_MESSAGE = `"${HEADLESS_AGENT_NAME}" is reserved for runs queued by a GitHub label`;

// A client that could name itself "simulated" would read as SIMULATED on the dashboard, and
// one named "claude-headless" could claim a run a label queued, through intake or a claim.
export const AgentNameSchema = z
  .string()
  .regex(AGENT_NAME_PATTERN)
  .refine((name) => name !== SIMULATED_AGENT_NAME, { message: SIMULATED_RESERVED_MESSAGE })
  .refine((name) => name !== HEADLESS_AGENT_NAME, { message: HEADLESS_RESERVED_MESSAGE });
