import { z } from 'zod';

import { SIMULATED_AGENT_NAME } from '../../entities/coding-agent.ts';

const AGENT_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const RESERVED_NAME_MESSAGE = `"${SIMULATED_AGENT_NAME}" is reserved for the built-in worker`;

// A client that could name itself "simulated" would read as SIMULATED on the dashboard.
export const AgentNameSchema = z
  .string()
  .regex(AGENT_NAME_PATTERN)
  .refine((name) => name !== SIMULATED_AGENT_NAME, { message: RESERVED_NAME_MESSAGE });
