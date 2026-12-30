import type { TicketTimeline } from '@agent-factory/contracts';

import { buildEvent, buildRun } from './run-fixtures.ts';

export const TICKET_ID = 7;

export const TIMELINE: TicketTimeline = {
  ticket: {
    id: TICKET_ID,
    repo: { id: 1, owner: 'demo', name: 'async-utils' },
    issueNumber: 12,
    title: 'Preserve input order in mapLimit',
    stage: 'in_progress',
    currentRun: buildRun({ workerId: 'worker-a1f3', agent: 'simulated', simulated: true }),
    usageTotal: null,
    retryable: false,
    stoppable: false,
    closable: false,
    hasMergeConflicts: false,
    hasFailedChecks: false,
    conflictsResolvable: false,
    checksFixable: false,
    updatedAt: '2026-11-30T07:31:06.000Z',
  },
  events: [
    buildEvent({ id: 1, message: 'Ticket created from demo/async-utils#12' }),
    buildEvent({ id: 2, type: 'run_queued', message: 'Run queued' }),
    buildEvent({
      id: 3,
      type: 'duplicate_ignored',
      message: 'Duplicate submission of demo/async-utils#12 ignored',
    }),
    buildEvent({
      id: 4,
      type: 'run_claimed',
      actor: 'worker-a1f3',
      message: 'Claimed by worker-a1f3',
    }),
    buildEvent({
      id: 5,
      type: 'file_inspected',
      actor: 'worker-a1f3',
      message: 'Inspected src/map-limit.ts',
      simulated: true,
    }),
  ],
  runs: [],
};
