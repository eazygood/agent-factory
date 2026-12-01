# Testing

## Levels

| Level       | Tool                        | Where                        | Covers                                                                                                     |
| ----------- | --------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Contracts   | Vitest                      | `packages/contracts/test/`   | The shared zod schemas (error envelope)                                                                    |
| Unit        | Vitest                      | `apps/api/test/unit/`        | Config, the app and its error envelope, the simulated agent, the worker loop, sample issue                 |
| Integration | Vitest + a running Postgres | `apps/api/test/integration/` | Migrations and constraints, intake and dedupe, claiming, the worker, the routes, two real worker processes |
| Web         | Vitest + Testing Library    | `apps/web/test/`             | Board and timeline screens and routes, polling, column grouping, formatting                                |

`pnpm test` runs the contracts, the api `unit` project and web. `pnpm test:integration` runs the
api `integration` project and needs Postgres already running
(`docker compose up -d --wait postgres`).

What to assert: the behaviour the spec cares about, not the implementation. A refactor must not
break a test.

## The test database

Integration connects to `TEST_DATABASE_URL`, by default
`postgres://agent_factory:agent_factory@127.0.0.1:5432/agent_factory_test`. The compose init
script creates `agent_factory_test` beside the dev database, so the suite never touches dev data.
CI sets the same variable against its Postgres service.

A file that needs the schema calls `useMigratedDatabase()`
(`apps/api/test/support/integration-db.ts`). It returns a `Knex` handle, rolls back and
re-migrates before the file's first test, empties every table (`TRUNCATE ... RESTART IDENTITY
CASCADE`) before each test, and closes the pool afterwards. Files run serially
(`fileParallelism: false`) because they share the one schema.

Helpers in `apps/api/test/support/`: `fake-agent.ts` (a `CodingAgent` you override),
`intake-fixtures.ts`, `db-reads.ts`, `wait-for.ts` (poll until a condition holds, with a
timeout). Convert `int8` and `count()` strings with `Number()` there, as the repositories do.

## Concurrency tests

Dedupe and claiming are tested against real Postgres, because a mock cannot prove a constraint
or `SKIP LOCKED`:

- the same issue submitted concurrently gives one ticket, one run and N-1 `duplicate_ignored`
  events; the same number in two repos gives two tickets (`intake.test.ts`);
- 8 concurrent claimers on one queued run: exactly one wins; 20 runs and 5 claimers: every run
  claimed exactly once; a run locked by another transaction is skipped, not waited on
  (`claiming.test.ts`).

## The two-process worker test

`worker-processes.test.ts` starts two real workers with `spawnWorker`
(`test/support/spawn-worker.ts`), which spawns `src/worker/run-worker.ts` with distinct `WORKER_ID`s
and short poll and step delays. After one queued run, it asserts exactly one `run_claimed` event
from one of the two ids and one `run_finished`. Two more send SIGTERM, and SIGINT twice as `pnpm` does, mid-run and assert
the run still reaches `succeeded` and the process exits 0. It exercises signals and the exit code,
which an in-process test cannot. Each test kills its children in `afterEach`.

## Web tests

jsdom with Testing Library (`apps/web/test/setup.ts`). There is no backend: `stubApi` in
`test/fetch-stub.ts` replaces `fetch`, keyed by `'METHOD /path'`, and an unstubbed request fails
the test. `test/render.tsx` renders under a fresh `QueryClient` (`renderWithQuery`, or `renderInRouter` for
components with a `<Link>`); route tests build the real router over a memory history. Cover every
reachable empty, loading and error state of every screen, and the SIMULATED badge.

## Running

```bash
pnpm test                                       # contracts, api unit, web
pnpm test:integration                           # api integration; Postgres must be running
pnpm --filter @agent-factory/api exec vitest run --project unit test/unit/worker-loop.test.ts
pnpm --filter @agent-factory/web exec vitest run test/board-screen.test.tsx
```

Before asking for approval to commit: `pnpm lint && pnpm format && pnpm typecheck && pnpm test`,
plus `pnpm test:integration` when the API changed.
