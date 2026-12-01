import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import type { NewTicketEvent } from '../entities/event.ts';
import { INTAKE_ACTOR } from '../entities/intake.ts';
import type { IntakeIssue, IntakeResult } from '../entities/intake.ts';
import * as repoManager from './repo-manager.ts';
import * as runManager from './run-manager.ts';
import * as ticketManager from './ticket-manager.ts';
import * as timelineManager from './timeline-manager.ts';

type IntakeEvent = Pick<NewTicketEvent, 'ticketId' | 'runId' | 'type' | 'message'>;

const recordIntakeEvent = ({ db, event }: { db: Knex; event: IntakeEvent }) =>
  timelineManager.recordEvent({
    db,
    event: { ...event, actor: INTAKE_ACTOR, simulated: false, payload: null },
  });

const issueReference = ({ intake }: { intake: IntakeIssue }) =>
  `${intake.repository.owner}/${intake.repository.name}#${intake.issue.number}`;

const recordDuplicate = async ({
  db,
  intake,
  repoId,
}: {
  db: Knex;
  intake: IntakeIssue;
  repoId: number;
}): Promise<IntakeResult> => {
  const existing = await ticketManager.findOneByIssue({
    db,
    repoId,
    issueNumber: intake.issue.number,
  });

  if (!existing) {
    throw new Error(`Ticket for ${issueReference({ intake })} vanished during intake`);
  }

  await recordIntakeEvent({
    db,
    event: {
      ticketId: existing.id,
      runId: null,
      type: 'duplicate_ignored',
      message: `Duplicate submission of ${issueReference({ intake })} ignored`,
    },
  });

  return { ticketId: existing.id, created: false };
};

const queueRun = async ({
  db,
  intake,
  ticketId,
}: {
  db: Knex;
  intake: IntakeIssue;
  ticketId: number;
}): Promise<IntakeResult> => {
  const run = await runManager.createOne({ db, ticketId, agent: intake.agent });

  await recordIntakeEvent({
    db,
    event: {
      ticketId,
      runId: null,
      type: 'ticket_created',
      message: `Ticket created from ${issueReference({ intake })}`,
    },
  });
  await recordIntakeEvent({
    db,
    event: { ticketId, runId: run.id, type: 'run_queued', message: 'Run queued' },
  });

  return { ticketId, created: true };
};

// The unique (repo_id, issue_number) decides who creates the ticket. A concurrent loser's
// insert waits for the winner's commit, so under READ COMMITTED it then finds the row.
export const intakeIssue = ({
  db,
  intake,
}: {
  db: Knex;
  intake: IntakeIssue;
}): Promise<IntakeResult> =>
  withTransaction({
    db,
    callback: async (trx) => {
      const repo = await repoManager.upsertOne({ db: trx, repo: intake.repository });
      const ticket = await ticketManager.createOne({
        db: trx,
        ticket: {
          repoId: repo.id,
          issueNumber: intake.issue.number,
          title: intake.issue.title,
          body: intake.issue.body,
          labels: intake.issue.labels,
          stage: 'queued',
        },
      });

      if (!ticket) {
        return recordDuplicate({ db: trx, intake, repoId: repo.id });
      }

      return queueRun({ db: trx, intake, ticketId: ticket.id });
    },
  });
