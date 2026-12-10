# Testing

## Levels

| Level       | Tool                        | Where                        | Covers                                                                                                                                                                                                                                                                                                   |
| ----------- | --------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts   | Vitest                      | `packages/contracts/test/`   | The shared zod schemas (error envelope, ids)                                                                                                                                                                                                                                                             |
| Unit        | Vitest                      | `apps/api/test/unit/`        | Config, the app and its error envelope, the simulated agent, the worker loop, sample issue, agent-name and external-run schemas, the GitHub signature check, the webhook plugin and payload schemas, the `pnpm smee` forwarder's missing-channel exit                                                    |
| Integration | Vitest + a running Postgres | `apps/api/test/integration/` | Migrations and constraints, intake and dedupe, claiming, the worker, the routes, two real worker processes, agent reservation, external claim, steps and finish, the signed webhook route, installation intake, the `factory` label trigger, `PATCH /api/repos/:repoId/config` and `pnpm repo:configure` |
| Web         | Vitest + Testing Library    | `apps/web/test/`             | Board and timeline screens and routes, polling, column grouping (five stages, Review included), formatting, the agent chip and the reported-by label                                                                                                                                                     |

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

`useApiApp({ env })` also takes the environment the app is built from; the webhook suites pass
`WEBHOOK_ENV`, because without `GITHUB_WEBHOOK_SECRET` and `FACTORY_GITHUB_OWNER` the webhook route
is not registered. `db-reads.ts` gains `countAllTables`, every table's row count by name, so a test
can prove a refused request wrote nothing anywhere.

### Signed-fixture helpers

The webhook suites never call the route with a hand-made header. They sign like GitHub does.

- `github-webhook-fixtures.ts`: `TEST_WEBHOOK_SECRET`, `TEST_OWNER` and `WEBHOOK_URL`;
  `WEBHOOK_ENV` (the process environment plus the secret and the owner); `sign({ body, secret })`,
  the `sha256=` HMAC of exact bytes; and `deliver({ app, event, payload, deliveryId, signature })`,
  which serialises the payload once, signs those bytes and `inject`s the request. A `deliveryId`
  or `signature` of `null` leaves that header out, a string or array overrides it (a wrong
  signature, or the header sent twice), and the delivery id is a fresh UUID by default.
- `github-trigger-fixtures.ts`: `issuesLabeled` builds an `issues` `labeled` payload, `labelIssue`
  delivers it, `connectTriggerRepo` and `disconnectTriggerRepo` deliver the `installation`
  `created` and `deleted` events for `TRIGGER_REPO`, `readRows` reads a table in id order, and
  `seedFinishedRuns` plants finished runs on other tickets so the daily cap can be reached without
  holding any ticket's active-run slot.
- `repo-config-fixtures.ts`: `seedConfigRepo` leaves a connected repo as installation intake does,
  `storeConfig` writes the allowlist, the checks or `updated_at` directly, and `readStoredConfig`
  reads them back.
- `configure-repo-cli.ts`: `useConfigureRepoCli()` listens on an ephemeral port with one connected
  repo per test and returns the environment to run the `pnpm repo:configure` entry point against it.

## GitHub intake tests

Unit tests, no database:

- `github-signature.test.ts`: the signature of the raw body is accepted; a different body, a
  different secret, a missing header, a header without `sha256=` and one of the wrong length are
  rejected, and the last without throwing.
- `github-webhook-plugin.test.ts`: a signature header that arrives as an array, or a request with
  no body at all, is answered 401 and not thrown.
- `github-webhook-schemas.test.ts`, `-bodies.test.ts` and `-issue.test.ts`: each handled event is
  read into its `GithubWebhook` kind; an unknown event is `ignored` (an inherited name like
  `constructor` is not a handler); extra fields GitHub adds are tolerated; text is stripped of NUL
  and cut to its limit, with the first 100 labels kept; a `__proto__` key pollutes nothing; and the
  error for a bad payload carries neither payload text nor the JSON parser's message.
- `config.test.ts`: the secret and the owner are set together or not at all, a short secret and a
  bad login are rejected, `SMEE_URL` must be https, and a validation error never echoes the secret.
- `forward-webhooks.test.ts`: `pnpm smee` run with an empty environment prints
  `Set SMEE_URL in .env to your smee.io channel` and exits 1. The environment is empty so that
  neither the shell nor a `.env` can supply a channel: no test ever reaches smee.io.

Integration tests, all through the real app with signed requests (`WEBHOOK_ENV`):

- `github-webhook-route.test.ts`: a wrong, missing or doubled signature is 401 and stores nothing; a
  request without a delivery id is 401 when unsigned and 400 when signed; the signature is checked
  over the raw bytes (an oddly spaced body that a re-serialisation would change is accepted when
  signed as sent); a `ping` is
  acknowledged and stored; an unknown event is stored and ignored; a redelivery answers
  `duplicate`, and concurrent redeliveries leave exactly one winner; a signed malformed payload is
  400 and stores no delivery.
- `github-webhook-route-limits.test.ts`: a body over 1 MiB is refused and stores nothing; exactly
  1 MiB is accepted, past the 320 KiB global limit; a signed body that is not JSON is refused
  without echoing it; and the raw-body parser and the 1 MiB limit stay out of the other routes.
- `github-installation.test.ts`: an installation by the owner connects every repo, with the owner
  as the only allowed sender; one by another account stores nothing; a repo that intake created
  first gets the owner once; a rename is followed by the GitHub id; a removed repo or a deleted
  installation disconnects only its own repos; a reinstall connects again; an ignored delivery is
  logged with the reason and never the payload.
- `github-trigger.test.ts`: an allowlisted `factory` label answers 202 and creates a `queued`
  ticket, a `queued` run for `claude-headless` and the `ticket_created` and `run_queued` events
  (actor `github-webhook`, not simulated); label and sender match case-insensitively; another
  label, a sender outside the allowlist, a disconnected repo and a repo never connected do
  nothing; a label while a run is active records a `duplicate_ignored` event and no new run; two
  concurrent deliveries leave one ticket and one run.
- `github-trigger-retry.test.ts`: a `failed` ticket labelled again is retried with a fresh
  snapshot; a relabel from `review` is ignored and keeps the snapshot; a failed ticket another
  delivery already requeued is left alone.
- `github-trigger-limits.test.ts`: the 20-runs-per-day cap stops the next label and counts only the
  last 24 hours; a null body stays null and an oversized one is cut; the simulated worker never
  claims a `claude-headless` run.
- `github-trigger-log.test.ts`: a refused trigger logs the delivery and the reason, and never the
  label or the text; a queued run logs nothing.
- `repo-config-routes.test.ts`: allow and disallow lowercase, sort and deduplicate logins; checks
  are replaced as given; each half is left alone when only the other is patched; the maximums are
  accepted; an unknown repo is 404 and a cross-site `PATCH` is 403.
- `configure-repo.test.ts` and `configure-repo-failures.test.ts`: the `pnpm repo:configure` CLI sets
  the allowlist and the checks and prints them, matches the repo case-insensitively, prefers the
  connected repo over an older disconnected one of the same name, and exits 1 with only a message
  (no stack trace, no file content) for an unknown repo, an API refusal, a missing or invalid
  checks file or an unreachable API.
- `migrations.test.ts` covers the milestone 2 schema: one `queued` or `running` run per ticket while
  finished runs do not count, a repeated delivery id refused, the new states accepted, and `down`
  stepping past rows that use them.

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

## GitHub intake: a manual acceptance walkthrough

The integration tests sign their own requests, so none of them crosses smee.io or talks to GitHub.
This walkthrough does, against a private test repo you can install an App on. Set up the App, the
install and `.env` first, following the "GitHub intake" section of the [README](../../README.md).

1. `docker compose up -d --wait postgres && pnpm db:migrate && pnpm dev`, and `pnpm smee` in a
   second terminal. `pnpm smee` prints a `Connected to` line and a `Forwarding` line that names
   the target, `http://127.0.0.1:3000/api/github/webhooks`, then one `POST <url> - <status>` line per
   delivery. If it exits at once, read the message (`Set SMEE_URL in .env to your smee.io channel`, or
   `Could not connect`). GitHub's delivery log shows smee.io's own reply, so read the API's
   answers in this terminal and the API log, not in GitHub.
2. In the App's Advanced tab, redeliver the `ping`. The `pnpm smee` terminal shows 200 and a row
   appears in `deliveries` for that delivery id
   (`docker compose exec postgres psql -U agent_factory -c 'select delivery_id from deliveries'`).
   That shows the secret and the forwarding work for a plain ASCII body. It does **not** show the
   signature survives smee: step 4 is the test for that.
3. Install the App on the test repo (or reinstall it, to get a fresh `installation` delivery).
   `curl -s localhost:3000/api/repos` lists the repo with `"status": "connected"`.
4. Add the `factory` label to an issue in that repo, as the account in `FACTORY_GITHUB_OWNER`. Use
   an issue whose title has a `<`, a `&` and an emoji: smee forwards `JSON.stringify` of the parsed
   body, not the bytes GitHub signed, so a body that serialises differently no longer matches its
   signature. The `pnpm smee` terminal shows 202 and a card appears in Queued at
   http://localhost:5173 with no SIMULATED badge. It stays there: no worker takes a
   `claude-headless` run yet. **If it shows 401, the signature did not survive smee.** The API must
   keep verifying the raw bytes, so change the tunnel to one that forwards the request unchanged
   rather than weakening the check.
5. Redeliver that `issues` delivery from the Advanced tab. No new card appears, and the `pnpm smee`
   terminal shows 200 where the first delivery showed 202 (the API answered `{"duplicate":true}`).
6. Label another issue from a second GitHub account (it needs triage access to the repo to be able
   to label). Nothing happens: no card, and the API log has `Label ignored` with
   `reason: sender_not_allowed`. Then add that
   login with `pnpm repo:configure --repo <owner>/<name> --allow <login>` and label a third issue from
   the same account: it queues.
7. Uninstall the App from the repo (or the account). `curl -s localhost:3000/api/repos` now shows
   `"status": "disconnected"`. Add the `factory` label to another issue: nothing happens, and the
   log has `Label ignored` with `reason: repo_not_connected`.

## Running

```bash
pnpm test                                       # contracts, api unit, web
pnpm test:integration                           # api integration; Postgres must be running
pnpm --filter @agent-factory/api exec vitest run --project unit test/unit/worker-loop.test.ts
pnpm --filter @agent-factory/web exec vitest run test/board-screen.test.tsx
```

Before asking for approval to commit: `pnpm lint && pnpm format && pnpm typecheck && pnpm test`,
plus `pnpm test:integration` when the API changed.
