# Testing

## Levels

| Level       | Tool                        | Where                        | Covers                                                                                                                                                          |
| ----------- | --------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts   | Vitest                      | `packages/contracts/test/`   | The shared zod schemas (error envelope, ids)                                                                                                                    |
| Unit        | Vitest                      | `apps/api/test/unit/`        | Config, the app and its error envelope, the simulated agent, the worker loop, sample issue, agent-name and external-run schemas                                 |
| Integration | Vitest + a running Postgres | `apps/api/test/integration/` | Migrations and constraints, intake and dedupe, claiming, the worker, the routes, two real worker processes, agent reservation, external claim, steps and finish |
| Web         | Vitest + Testing Library    | `apps/web/test/`             | Board and timeline screens and routes, polling, column grouping, formatting, the agent chip and the reported-by label                                           |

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

The external-agent tests add two more. `api-app.ts` exports `useApiApp()`: it builds the real
Fastify app once per file and migrates the test database, empties the tables before each test and
closes the app afterwards. A test reaches the routes with `app().inject`, through a getter because
the app only exists once `beforeAll` has run. `external-run-fixtures.ts` holds `intakeForAgent`
(intake a ticket with a reserved agent, returning `{ ticketId, runId }`), `claimOverHttp`,
`startClaimedRun` (intake then claim), `claimSimulatedRun` (a run the built-in worker took),
`postStepOverHttp`, `finishOverHttp` and the `FILE_STEP`, `EDIT_STEP` and `CHECK_STEP` bodies.

## Concurrency tests

Dedupe and claiming are tested against real Postgres, because a mock cannot prove a constraint
or `SKIP LOCKED`:

- the same issue submitted concurrently gives one ticket, one run and N-1 `duplicate_ignored`
  events; the same number in two repos gives two tickets (`intake.test.ts`);
- 8 concurrent claimers on one queued run: exactly one wins; 20 runs and 5 claimers: every run
  claimed exactly once; a run locked by another transaction is skipped, not waited on
  (`claiming.test.ts`);
- the simulated worker skips a run reserved for another agent and takes the next unreserved one
  (`agent-reservation.test.ts`);
- many concurrent claims of one reserved ticket: exactly one wins, the rest get 409
  (`external-claim.test.ts`);
- two simultaneous finishes: one wins, one `run_finished` is recorded, the other gets 409. A step
  behind a finish is forced, not raced: the test holds the run row's lock in an open transaction,
  posts a step, checks it is still waiting after `LOCK_WAIT_MS`, then closes the run and expects
  the step to get 409 and write no event. Removing `.forUpdate()` fails it
  (`external-finish.test.ts`);
- a run the simulated worker owns: a step or a finish from the external endpoints gets 409 and
  writes nothing, so a run cannot get a second, agent-reported `run_finished`
  (`external-simulated-run.test.ts`).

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
reachable empty, loading and error state of every screen, the SIMULATED badge, the agent chip and
the "reported by agent" label (`agent-labels.test.tsx`).

## The `/factory` skill: a manual walkthrough

The skill is a prompt, not code, so no test runs it. The HTTP calls it makes are covered by the
integration tests above; the skill itself is checked by hand, against a real issue in a repo you
can clone.

1. `docker compose up -d --wait postgres && pnpm db:migrate && pnpm dev`, and `pnpm worker` in a
   second terminal.
2. `ln -s "$(pwd)/skills/factory" ~/.claude/skills/factory`.
3. In a clone of the issue's repo, open Claude Code and run `/factory <issue URL>`.
4. Open http://localhost:5173. The card appears in Queued with the `claude-code` chip, moves to
   In progress when the claim lands, and each reported step shows on the timeline with "reported
   by agent". It never carries SIMULATED, and the simulated worker never takes it.
5. When the session finishes, the card lands in Done if every check it reported exited 0 and in
   Failed otherwise. Run `/factory` with the same URL again: the ticket is reused, the claim
   answers 409, and the skill tells you the stage and who holds it.
6. After a `succeeded` run the skill shows the changed files and asks before it commits. Answer no
   and check the worktree is untouched (`git status` shows the edits, no new commit). Answer yes on
   a run in a repo you can push to and check: only the named files were staged, the PR is a draft,
   its body says `Closes #<n>` and that the checks are agent-reported, and nothing was merged.

## Running

```bash
pnpm test                                       # contracts, api unit, web
pnpm test:integration                           # api integration; Postgres must be running
pnpm --filter @agent-factory/api exec vitest run --project unit test/unit/worker-loop.test.ts
pnpm --filter @agent-factory/web exec vitest run test/board-screen.test.tsx
```

Before asking for approval to commit: `pnpm lint && pnpm format && pnpm typecheck && pnpm test`,
plus `pnpm test:integration` when the API changed.
