import { RunIdSchema } from '@agent-factory/contracts';
import { z } from 'zod';

import type { AgentStepReport } from '../../entities/external-run.ts';
import { AgentNameSchema } from './agent-name-schema.ts';
import { withoutNul } from './without-nul.ts';

// The session id becomes runs.worker_id and events.actor, both varchar(64).
const SESSION_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const TEXT_MAX_LENGTH = 500;
const EXIT_CODE_MAX = 255;

export const SessionIdSchema = z.string().regex(SESSION_ID_PATTERN);

export const ClaimBodySchema = z.object({
  agent: AgentNameSchema,
  sessionId: SessionIdSchema,
});

export type ClaimBody = z.infer<typeof ClaimBodySchema>;

export const RunParamsSchema = z.object({
  runId: z.coerce.number().pipe(RunIdSchema),
});

export type RunParams = z.infer<typeof RunParamsSchema>;

const stepText = withoutNul.min(1).max(TEXT_MAX_LENGTH);

// A discriminated union of plain objects: zod drops unknown keys, so a client `payload` never
// reaches the manager and the server alone decides what the stored payload says.
export const StepBodySchema = z.discriminatedUnion('type', [
  z.object({ type: z.enum(['file_inspected', 'edit_prepared']), message: stepText }),
  z.object({
    type: z.literal('check_ran'),
    message: stepText,
    command: stepText,
    exitCode: z.number().int().min(0).max(EXIT_CODE_MAX),
  }),
]) satisfies z.ZodType<AgentStepReport>;

export type StepBody = z.infer<typeof StepBodySchema>;

export const FinishBodySchema = z.object({
  status: z.enum(['succeeded', 'failed']),
});

export type FinishBody = z.infer<typeof FinishBodySchema>;
