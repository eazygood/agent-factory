import type { Knex } from 'knex';

import type { IntakeIssue, IntakeResult } from '../entities/intake.ts';
import { intakeManager } from '../managers/index.ts';

export const submitIssue = ({
  db,
  intake,
}: {
  db: Knex;
  intake: IntakeIssue;
}): Promise<IntakeResult> => intakeManager.intakeIssue({ db, intake });
