import type { Knex } from 'knex';

import { HEADLESS_AGENT_NAME, type CodingAgent } from '../../src/entities/coding-agent.ts';
import type { RepoCheck } from '../../src/entities/repo.ts';
import type { Run } from '../../src/entities/run.ts';
import type { WaitBeforeNextAttempt } from '../../src/managers/github/run-pipeline/context.ts';
import { workClaimedHeadlessRun } from '../../src/managers/github/run-pipeline/pipeline-manager.ts';
import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { claimNextRun, type ClaimedRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import type { Logger } from '../../src/types.ts';
import { fakeAgent } from './fake-agent.ts';
import { instantWait } from './fake-waits.ts';
import { fakeRunPorts, ISSUE, type FakeRunPorts } from './fake-run-ports.ts';
import { sampleIntake } from './intake-fixtures.ts';
import { CONFIG_REPO, seedConfigRepo, storeConfig } from './repo-config-fixtures.ts';

export const WORKER = 'headless-a1f3';
export const OWNER = 'factory-owner';
export const ISSUE_NUMBER = 12;
export const TESTS_CHECK: RepoCheck = { name: 'tests', command: 'pnpm test' };
export const LINT_CHECK: RepoCheck = { name: 'lint', command: 'pnpm lint' };
export const ANTHROPIC_KEY = 'sk-ant-api03-integration-key';

export const headlessAgent = (overrides: Partial<CodingAgent> = {}): CodingAgent =>
  fakeAgent({ name: HEADLESS_AGENT_NAME, simulated: false, ...overrides });

export const agentFinishing = ({
  status,
  message,
}: {
  status: 'succeeded' | 'failed';
  message: string;
}): CodingAgent => headlessAgent({ workTicket: () => Promise.resolve({ status, message }) });

export type CapturingLogger = Logger & { errors: { details: object; message: string }[] };

export const capturingLogger = (): CapturingLogger => {
  const errors: CapturingLogger['errors'] = [];

  return {
    info: () => undefined,
    warn: () => undefined,
    error: (details, message) => {
      errors.push({ details, message });
    },
    errors,
  };
};

// A connected repo with an installation, the checks a test names, and a queued headless run
// claimed by WORKER, so it is `running` with a heartbeat as the real worker leaves it. A claim
// with a `traceId` is one a worker with tracing on made.
export const claimConfiguredRun = async ({
  db,
  checks = [TESTS_CHECK],
  traceId = null,
}: {
  db: Knex;
  checks?: RepoCheck[];
  traceId?: string | null;
}): Promise<ClaimedRun> => {
  const repo = await seedConfigRepo({ db });

  await storeConfig({ db, repoId: repo.id, checks });
  await intakeIssue({
    db,
    intake: {
      ...sampleIntake({ ...CONFIG_REPO, number: ISSUE_NUMBER }),
      agent: HEADLESS_AGENT_NAME,
    },
  });

  const claim = await claimNextRun({ db, workerId: WORKER, agent: headlessAgent(), traceId });

  return claim!;
};

export const runHeadless = ({
  db,
  claim,
  fake,
  agent = headlessAgent(),
  signal = new AbortController().signal,
  secrets = [ANTHROPIC_KEY],
  logger = capturingLogger(),
  waitBeforeNextAttempt = instantWait,
}: {
  db: Knex;
  claim: ClaimedRun;
  fake: FakeRunPorts;
  agent?: CodingAgent;
  signal?: AbortSignal;
  secrets?: readonly string[];
  logger?: Logger;
  waitBeforeNextAttempt?: WaitBeforeNextAttempt;
}): Promise<Run | null> =>
  workClaimedHeadlessRun({
    db,
    claim,
    agent,
    ports: fake.ports,
    workerId: WORKER,
    owner: OWNER,
    signal,
    logger,
    secrets,
    waitBeforeNextAttempt,
  });

type EventRow = {
  type: string;
  message: string;
  payload: Record<string, unknown> | null;
  actor: string;
  simulated: boolean;
};

export const readEvents = ({ db, ticketId }: { db: Knex; ticketId: number }): Promise<EventRow[]> =>
  db(DbTables.Events)
    .where({ ticket_id: ticketId })
    .orderBy([{ column: 'created_at' }, { column: 'id' }])
    .select<EventRow[]>('type', 'message', 'payload', 'actor', 'simulated');

export const readStage = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<string> =>
  (await db(DbTables.Tickets).where({ id: ticketId }).first<{ stage: string }>('stage')).stage;

export const finishedMessages = ({ events }: { events: EventRow[] }): string[] =>
  events.filter(({ type }) => type === 'run_finished').map(({ message }) => message);

type PortOverrides = Parameters<typeof fakeRunPorts>[0];

// One whole run: a claimed headless run, fake ports, and what the run left on the timeline. A
// `title` is the title GitHub reports for the issue, which is the one the run works from.
export const runScenario = async ({
  db,
  ports,
  checks,
  title,
  agent,
  waitBeforeNextAttempt,
  traceId,
  logger,
}: {
  db: Knex;
  ports?: PortOverrides;
  checks?: RepoCheck[];
  title?: string;
  agent?: CodingAgent;
  waitBeforeNextAttempt?: WaitBeforeNextAttempt;
  traceId?: string;
  logger?: Logger;
}) => {
  const claim = await claimConfiguredRun({ db, checks, traceId });
  const fake = fakeRunPorts(
    title === undefined
      ? ports
      : {
          ...ports,
          github: { fetchIssue: () => Promise.resolve({ ...ISSUE, title }), ...ports?.github },
        },
  );
  const run = await runHeadless({ db, claim, fake, agent, logger, waitBeforeNextAttempt });
  const events = await readEvents({ db, ticketId: claim.ticket.id });

  return { claim, fake, run, events, branch: `factory/issue-${ISSUE_NUMBER}` };
};
