import type { Knex } from 'knex';

import type { IntakeIssue, IntakeResult } from '../entities/intake.ts';
import * as intakeManager from '../managers/intake-manager.ts';

export const submitIssue = ({
  db,
  intake,
}: {
  db: Knex;
  intake: IntakeIssue;
}): Promise<IntakeResult> => intakeManager.intakeIssue({ db, intake });
