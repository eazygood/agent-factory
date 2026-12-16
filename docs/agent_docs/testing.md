# Testing

## Levels

| Level       | Tool                        | Where                        | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------- | --------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts   | Vitest                      | `packages/contracts/test/`   | The shared zod schemas (error envelope, ids, the run summary's pull request, workspace path and log flag, the usage of a run and of a ticket)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Unit        | Vitest                      | `apps/api/test/unit/`        | Config, the app and its error envelope, the simulated agent, the worker loop, sample issue, agent-name and external-run schemas, the GitHub signature check, the webhook plugin and payload schemas (`pull_request.closed` too), the `pnpm smee` forwarder's missing-channel exit, and the headless adapters: agent prompt and stream parser, Docker, git, GitHub App, sandbox, workspace, run log and its reader, path guard, redaction, heartbeat, SIGINT debounce, host guard, API token, worker runtime, and the usage monitoring (the model proxy, the usage meter and price table, the usage saver, the watchdog and alive counter, container labels and the janitor) |
| Integration | Vitest + a running Postgres | `apps/api/test/integration/` | Migrations and constraints, intake and dedupe, claiming, the worker, the routes, two real worker processes, agent reservation, external claim, steps and finish, the signed webhook route, installation intake, the `factory` label trigger, `PATCH /api/repos/:repoId/config` and `pnpm repo:configure`, the headless run (`github-run*`), the lease and its sweep (`run-lease*`, `headless-worker*`), the pull request outcome (`github-outcome`), the run log route, the usage writes and the board's usage totals, orphan-container cleanup, the worker's model proxy                                                                                                   |
| Web         | Vitest + Testing Library    | `apps/web/test/`             | Board and timeline screens and routes, polling, column grouping (five stages, Review included), formatting, the agent chip and the reported-by label, the card's pull request link, a failed run's "View log" link and workspace path, the usage line, and the attempts list on the timeline                                                                                                                                                                                                                                                                                                                                                                                |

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
- `api-token.ts`: `TEST_API_TOKEN`, `WRONG_API_TOKEN`, the environments with and without it, and
  `bearer(token)`, the `authorization` header.

### Headless helpers

None of these needs Docker, a GitHub account or a model key. Each stands in for the one thing
outside the process.

- `fake-run-container.ts` and `headless-agent-fixtures.ts`: `fakeRunContainer` and
  `scriptedContainer` are a `RunContainer` that prints scripted `stream-json` lines and exits as
  told (`EXITED_OK`, `EXITED_CLEANLY`), so the agent adapter is tested without a process.
- `fake-docker.ts` and `fake-docker.cjs`: `useFakeDocker()` puts a stand-in `docker` first on the
  `PATH`. Its config chooses the `output`, the `exitCode`, whether it `hang`s until `docker kill`,
  whether it ignores that (`ignoreKill`) and which environment variables to `recordEnv`; every call
  lands in `calls.jsonl` for the test to read. The Docker adapter's real `spawn`, line splitting
  and kill path run against it.
- `fake-run-ports.ts`: `fakeRunPorts` is the seven ports of `entities/run-ports.ts` (workspace,
  sandbox, git, GitHub, model access, janitor and log) with every call recorded, over `BASE_COMMIT`, `DEFAULT_BRANCH`, `PULL_REQUEST` and `BOT`. The model access port opens an empty
  session and the janitor finds nothing, so a test that needs usage or containers overrides them. Its `fake-moving-branch.ts`
  sibling is a default branch that gains a commit after the agent's checkout, to prove the publish
  clone is cut from the commit the agent worked on.
- `github-run-fixtures.ts`, `headless-worker-harness.ts` and `headless-worker-fixtures.ts`: a
  headless run through the real managers and the fake ports (`runHeadless`, `runScenario`,
  `claimConfiguredRun`), and the worker loop with `TEST_INTERVALS` far shorter than production's
  (`useHeadlessWorkers`, `queueRun`, `blockingAgent`). `WAIT_TIMEOUT_MS` is 5 s and `TEST_TIMEOUT_MS`
  20 s. `run-lease-fixtures.ts` has `startHeadlessRun`, `setHeartbeatAge` and `LEASE_MS`.
- `git-fixtures.ts`, `stub-git.ts` and `hostile-patches.ts`: real git. `useGitSandbox()` makes a
  bare remote with a seed commit and clones of it, so the git adapter runs real `git`.
  `useStubGit()` puts a `git` that sleeps `STUB_SLEEP_SECONDS` on the `PATH`, to prove the timeout.
  `hostile-patches.ts` lists each hostile patch with the paths real git stages for it, and
  `describeAgainstRealGit` applies it in a real repository and requires every path git stages to
  be one the patch parser reported. Git judges the parser, not an opinion.
- `github-app-keys.ts`, `github-app-setup.ts` and `fake-github.ts`: a throwaway RSA key to sign the
  App JWT with, and `createFakeGithub()`, a stand-in `fetch` that records each request and answers from replies
  keyed `METHOD /path` (an unknown route is a 404, so a wrong path fails loudly).
- `run-log-directory.ts`, `run-log-route-fixtures.ts` and `workspace-fixtures.ts`: a temporary
  workspaces directory, and a headless run seeded in the database with its log on disk, for the log
  route and the retention tests (`useWorkspaceSandbox`, `seedHeadlessRun`).
- `query-capture.ts`: records every query and transaction knex issues (`captureQueries`), so a test
  can prove the lock order (the run row before the ticket row, and no step event inside a
  transaction that writes the run) and that the board costs the same number of queries for any
  number of tickets.
- `fake-anthropic.ts` and `model-proxy-fixtures.ts`: `createFakeAnthropic()` is a local upstream that
  records each request and answers as scripted (`respondBytes`, `respondParts` with a gate or a
  dropped connection, `respondNothing`); the fixtures hold the canary keys that must never reach a
  log, `loggerCapture()` and `authHeadersFor`.
- `fake-model-proxy.ts` and `fake-janitor.ts`: a `ModelAccessHost` that only records whether it was
  started and stopped, and a janitor whose removal takes the container out of what is listed next,
  so a second cleanup sees what a real one would.
- `run-usage-fixtures.ts` and `board-usage-fixtures.ts`: `fakeModelAccess` and the `STAND_IN`, live
  and final usages for a run through the agent phase; `seedTicket` runs a ticket's attempts through
  the real usage writes, and `readBoard` and `readTimeline` read the API.
- `watchdog-harness.ts`: `useWatchdogHarness()` runs `docker/agent-watchdog.sh` against a counter
  file the test controls and reports the exit code, the time and stderr; it kills whatever a test
  leaves running.
- `github-outcome-fixtures.ts`: `pullRequestClosed` and `closePullRequest` build and deliver a signed
  `pull_request` `closed` payload for a `factory/issue-` branch; `seedReviewTicket` leaves a ticket
  in Review with the run that opened the pull request.

The unit tests that run real git have no timeout of their own, so Vitest's default 5 s applies. On a
loaded machine one can exceed it: rerun the file alone before reading it as a failure.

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

## Headless agent tests

Nothing here starts a real container, calls GitHub or spends a model token. The Docker adapter
runs against `useFakeDocker()`, git adapter tests run real `git` on temporary repositories, and
the manager tests hand the run `fakeRunPorts`.

Unit tests, no database:

- `agent-prompt.test.ts`: the issue sits in one pair of delimiters, the instructions outside it,
  and a delimiter inside the title or body is escaped, so the issue cannot close its own block.
- `claude-stream-parser*.test.ts`, `headless-agent-*.test.ts`: a `stream-json` line becomes a
  `file_inspected` (`Read`, `Glob`, `Grep`) or `edit_prepared` (`Edit`, `Write`) step; `Bash`,
  unknown tools and anything malformed are not steps. The container gets only the environment its
  model session built (the proxy address and the stand-in, never the real key), the command runs
  under `agent-watchdog` and is an argv array, a clean exit succeeds, a timeout or `error_max_turns` is the limit
  message, any other failure is the error message, and no stream text reaches the outcome.
- `docker-adapter*.test.ts`, `line-splitter.test.ts`: one throwaway container with the fixed flags,
  environment values passed through the child's environment and never argv, a timeout or an abort
  runs `docker kill` and a container that ignores it is sent SIGKILL, and lines split across
  chunks, CRLF endings and multi-byte characters come out whole while an oversize line is cut.
- `git-adapter*.test.ts`, `git-patch-paths*.test.ts`, `github-path-guard.test.ts`: real git. Hooks,
  fsmonitor and credential helpers are off, the token travels as an extra header and is never in
  `.git/config`, a URL or an error, the developer's `GIT_*` variables and global config are
  scrubbed, a timeout or an abort kills git, and the patch parser reports every path git would
  stage, quoted, renamed and framed ones included, so the `.github/` guard cannot be walked around.
- `github-app-*.test.ts`: the App JWT, a one-repository installation token, the default branch, the
  bot identity, opening the pull request and requesting the review; every request has a timeout and
  takes the run's signal, and no error carries the JWT, the key, the token or a response body.
- `sandbox-adapter*.test.ts`, `patch-collector.test.ts`: a check and the patch export each run in
  their own container with no environment, and the export is refused one byte past
  `EXPORT_PATCH_MAX_BYTES`.
- `workspace-adapter*.test.ts`, `run-log-adapter*.test.ts`, `run-log-reader-adapter.test.ts`,
  `redaction.test.ts`: directories and the log are owner-only, `remove` deletes the checkout and the
  publish clone and keeps the log, retention removes run directories past the age and follows no
  symlink, the log redacts every registered secret and token shape before it writes (a secret
  registered later applies to later lines only), and the reader serves only an absolute path inside
  the workspaces directory.
- `heartbeat*.test.ts`: renewal every interval, a lost lease stops the timer and calls `onLost`
  once, a thrown renewal is retried and is not a lost lease, and `stop` waits for a renewal in
  flight.
- `sigint.test.ts`: the two SIGINTs one Ctrl-C delivers under `pnpm` count as one; a second one
  `SIGINT_DEBOUNCE_MS` or more later is the second; three rapid ones are still the first.
- `host-guard.test.ts` and `api-token.test.ts`: a request whose `Host` is not a loopback name is
  refused with 403 in the error envelope, on every route including the webhook and an unknown one;
  the token check accepts only the `Bearer` form of the configured token and nothing when none is
  configured.
- `config-worker.test.ts`, `config-workspaces-dir.test.ts`, `worker-runtime.test.ts`: for
  `AGENT=claude-headless` every missing one of `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_PATH` and
  a model key (one of `FACTORY_ANTHROPIC_API_KEY` or `FACTORY_OPENROUTER_API_KEY`; see
  `config-model-access.test.ts` below) is named at once and a malformed `GITHUB_APP_ID` is rejected,
  and for `simulated` all of them are ignored, even malformed or empty; `FACTORY_WORKSPACES_DIR`
  defaults, expands a leading `~/` and rejects a relative path; the runtime opens no process and no
  connection while it is built, and lists the model key, the webhook secret, the PEM and the API
  token as secrets.

Integration tests, through the real managers over Postgres with `fakeRunPorts`:

- `github-run.test.ts`, `-agent`, `-checks`, `-github-dir`, `-publish`, `-publish-failures`,
  `-base-commit`: a repo with no checks fails before any spend; each failure ends the run with its
  fixed message and puts the cause in the log only; the agent's steps and each check are events of
  the worker, never simulated; the first failing check stops the rest; gate one refuses a patch
  that renames a file out of `.github/` or edits `.GitHub/` before the publish clone, and gate two
  refuses a commit whose changed paths hold `.github/` in any spelling before the push; the publish
  clone is cut from the commit the checks ran on even if the default branch moved; the pull request
  is opened from `factory/issue-<n>-run-<runId>`, the owner is asked to review, and the workspace
  is removed after success and kept after every failure.
- `github-run-stop.test.ts`, `github-run-lease.test.ts`: a stop (operator) or a lost lease at each
  phase (first clone, agent, check, export, publish clone, push, pull request) ends the run
  without the next side effect: nothing is pushed or opened after it.
- `github-run-lock-order.test.ts`: with `query-capture.ts`, no step or check event sits inside a
  transaction that writes the run, and the run row is written before the event in the success and
  the failure transaction.
- `run-lease.test.ts`, `run-lease-sweep.test.ts`, `run-lease-migration.test.ts`,
  `run-renew-timeout.test.ts`: renewal and finish are fenced on `worker_id` and `running`; the sweep
  fails a run whose heartbeat is 3 minutes old with one `run_finished`, leaves a recent beat, a null
  beat and a `claude-code` run alone, gives each expired run to exactly one of two concurrent sweeps,
  skips a row another transaction holds, rolls back whole when the event write fails, and cuts the
  old owner off; a renewal on a locked row rejects within `RUN_RENEW_QUERY_TIMEOUT_MS` instead of
  hanging.
- `headless-worker*.test.ts`: the worker sweeps when it starts and on its interval, claims only
  runs reserved for `claude-headless`, stops its agent when the heartbeat finds the lease lost,
  keeps working through renewals that throw, fails the run in flight as stopped by the operator
  when told to stop and resolves only after the renewal in flight settles, and removes the ticket's
  earlier workspaces before a run and the ones past the retention once, when it starts.
- `github-outcome.test.ts`: a merged pull request on a `factory/issue-` branch moves the ticket to
  Done and a closed one to Failed, each with one event and the run left as it was; a redelivery
  records one event; another branch, an unknown number, another repo's number and an unreadable
  payload change nothing; a relabel after a closed PR queues a new run.
- `run-log-route.test.ts`: the log is plain text, never sniffed or cached, markup served as bytes; a
  deleted file, no stored path and an unknown run are 404 without naming the path; a bad id is 400;
  a path outside the directory, a symlink, a sibling directory that shares the prefix and a pipe
  are refused; a request from another `Host` is refused; an API started with `AGENT=simulated`
  serves nothing.
- `repo-config-auth.test.ts`: `PATCH /api/repos/:repoId/config` is 401 without the right token,
  before it validates the body, and is closed when no `FACTORY_API_TOKEN` is set; reads need no
  token.
- `run-summary-fields.test.ts`: a run on the board carries its pull request, its workspace path and
  whether it has a log, never the log path itself; a simulated run carries none. `run-find-by-ticket.test.ts`
  returns a ticket's runs newest first.

## Usage monitoring tests

Nothing here calls a model API or needs Docker. The proxy runs against `createFakeAnthropic()`, a
local HTTP server that stands in for the upstream, so the real `node:http` code, the headers on the
wire and the byte framing are all exercised. Even the watchdog tests need only a POSIX shell.

Unit tests, no database:

- `model-proxy*.test.ts` (ten files): a stand-in is swapped for the real key before the request goes
  upstream and never the other way (Anthropic `x-api-key`, OpenRouter `Authorization: Bearer`); an
  unknown, missing or closed stand-in is 401 with nothing forwarded; a path or method outside the
  allowlist, `HEAD` included, is 403 before the credential is looked at; a body past
  `MAX_REQUEST_BYTES` is 413; an upstream that never answers is 504; a stream that keeps sending is
  not cut, one that goes quiet after its headers is, keeping the usage seen so far. `count_tokens` is
  forwarded and not metered. `accept-encoding` upstream is always `identity`; a gzip, deflate or br
  reply is decoded for metering and passed through unchanged, and one that cannot be decoded counts
  as one unknown call. A non-2xx answer is not a call. Two sessions never count to each other, and
  `close` waits for the calls in flight, so `onUsage` never fires after it resolves. A meter that
  throws (on a chunk or at the end, plain or gzip) leaves the reply intact and counts the call as
  unknown, and a usage callback that throws fails neither the reply nor the close. No log line holds
  a body, a header value, the key or the stand-in; a wildcard bind host is refused in every spelling.
- `usage-meter*.test.ts`, `model-usage.test.ts`: the usage is read from a server-sent-event stream
  (the start's values, then the last delta's, including OpenRouter's all-zero start) and from a plain
  JSON reply, however it is chunked, one byte at a time included; cache writes are counted by
  lifetime and a total larger than the split counts the remainder as 1h; a corrupt number (negative,
  fractional, `1e999`) makes the call unreadable and adds no tokens, and a later error event does not
  rescue it; the models list is normalized and a null cost stays null once any model is unpriced.
- `model-prices*.test.ts`, `model-id-normalize.test.ts`: the price table per model, the Haiku tier
  above 100k prompt tokens, and the id normalization (provider prefix, `[1m]`, dots to hyphens, a
  trailing date) with exact-or-dated matching, so a model that only starts the same does not take
  another's price.
- `usage-saver.test.ts`: one save in flight, the offers made meanwhile merged into the newest, `drain`
  resolving after the last save, and a rejected save not stopping the next.
- `config-model-access.test.ts`, `worker-runtime-model-access.test.ts`, `worker-runtime-instance.test.ts`:
  exactly one of the two keys (both or neither is refused, naming the variables and quoting no
  value; a bare `OPENROUTER_API_KEY` is ignored; a simulated worker ignores all of it), the model pin
  and the two proxy hosts, the container getting the stand-in and never the real key, the key listed
  among the secrets, and `instanceIdOf` hashing the database name and the host and never the URL.
- `agent-watchdog*.test.ts`, `watchdog-harness.ts`: see below.
- `alive-writer.test.ts`, `headless-agent-alive.test.ts`: the counter counts 1, 2, 3 and its first
  tick is on disk before the container starts; the file is 0644 whatever the umask; a failed tick is
  skipped and reported once, by its error code and never a path; `stop` leaves no temp file; the
  adapter starts the writer before the container and stops it in every case.
- `docker-adapter-mounts.test.ts`, `container-labels.test.ts`, `docker-janitor-adapter.test.ts`: the
  `--label`, read-only `-v` and `--add-host` arguments, a label value with a line break or a mount
  path with a colon refused, the four labels on the agent, check and export containers, and the
  janitor listing only this instance, removing only validated names and logging counts and error
  codes alone.
- `headless-agent-container.test.ts` (extended): the container gets exactly the session's env and no
  `ANTHROPIC_API_KEY` of its own.

The watchdog tests run `docker/agent-watchdog.sh` itself, under a Docker-less POSIX shell, so they
need no container and no Docker VM. They use real wall-clock time (a 2 s stale limit, so the file
takes about 23 s) and the margins are about a second: on a loaded machine rerun the file alone
before reading a failure as real. They cover the kill when the counter stops changing, a child kept
alive while it changes and its exit code passed on, the hard limit that kills even a ticking
counter, a missing, empty or unreadable counter counting as no information, a command that ignores
TERM being killed with 137 after the grace period, and a usage error exiting 2 without running
anything.

Integration tests, over Postgres:

- `run-usage.test.ts`, `run-usage-migration.test.ts`: `recordAgentStart`, `recordUsage` and
  `recordFinalUsage` round-trip as numbers, a second write sets the totals instead of adding, a
  started run with nothing saved reads as zeros and not as unpriced, every write returns null and
  changes nothing once the run is failed or owned by another worker, the `billing` check rejects
  other values, and the migration adds nullable columns of the listed types and drops them on the
  way down.
- `github-run-usage*.test.ts`: the agent phase stores `agent_started_at` before the agent runs and
  the final usage after; a lost lease before the start closes the session and runs nothing; a
  session that cannot open fails the run without a close; one that cannot close keeps the outcome and
  writes no final; a failed save is logged and changes nothing; the stand-in is redacted from the
  log; the final save waits for a live save in flight.
- `board-usage.test.ts`, `board-usage-state.test.ts`, with `board-usage-fixtures.ts`: a card totals
  its attempts, flags `atLeast` and `costUnknown`, and has no total when no attempt reached the
  agent; the timeline lists the attempts newest first; the SQL state of every combination of final
  write, unknown calls and status agrees with `usageStateOf`; and, with `query-capture.ts`, the board
  costs the same number of queries for 1 ticket and for 20, with exactly one aggregate query.
- `headless-worker-proxy.test.ts`: the worker starts the proxy before it claims, stops it after the
  run in flight and not before, and when the proxy cannot start it fails at once, claiming and
  sweeping nothing.
- `orphan-containers*.test.ts`, `orphan-selection.test.ts`: the containers of failed, finished,
  missing and stale runs are removed and one of a running run with a fresh heartbeat is kept; at
  start the worker also removes the containers labelled with its own id; it claims nothing until that
  cleanup is done, and a cleanup that fails is only logged; the selection reads every run in one
  query and never writes.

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
  (`external-simulated-run.test.ts`);
- two sweeps at once give each expired run to exactly one of them, a run another transaction holds
  is skipped and swept once released, and after the sweep the old owner's `renewLease` and
  `recordPullRequest` return null (`run-lease-sweep.test.ts`);
- a renewal on a run row someone else has locked rejects within about a second and cancels its
  query instead of hanging (`run-renew-timeout.test.ts`);
- a merged pull request delivered twice records one outcome event (`github-outcome.test.ts`).

## The two-process worker test

`worker-processes.test.ts` starts two real workers with `spawnWorker`
(`test/support/spawn-worker.ts`), which spawns `src/worker/run-worker.ts` with distinct `WORKER_ID`s
and short poll and step delays. Four tests:

- after one queued run, exactly one `run_claimed` event from one of the two ids and one
  `run_finished`;
- SIGTERM mid-run: the run still reaches `succeeded` and the process exits 0;
- SIGINT twice at once, as `pnpm` delivers one Ctrl-C: the same, because the debounce counts them
  as one;
- a second SIGINT after the debounce: the process exits at once with 130, the run stays `running`
  and has no `run_finished`.

It exercises signals and the exit code, which an in-process test cannot. Each test kills its
children in `afterEach`. These workers use the default agent, the simulated one. The headless worker's stop and lease
paths are tested in process (`headless-worker-stop.test.ts`, `headless-worker-lease.test.ts`), and
`sigint.test.ts` covers the debounce arithmetic.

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
   http://localhost:5173 with no SIMULATED badge. With no headless worker running it stays there,
   and the simulated worker never takes it; with one running the card moves on (see
   [Manual acceptance](#manual-acceptance-headless-agent)). **If it shows 401, the signature did not
   survive smee.** The API must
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

## Manual acceptance (headless agent)

The tests stand in for Docker, GitHub, Claude and the clock. This list is what they cannot prove,
so run it against a private test repo before trusting the headless agent.

**What has been run.** Four real runs (`claude-sonnet-5-5`, an Anthropic key, Colima with a host
mount, a throwaway GitHub repo) covered checks 1, 2, 6, 7, 8 and 9, and the dead-worker half of
check 3. Each run made 3 model calls, none unknown, all on Sonnet, and the factory's cost matched
Claude Code's own `total_cost_usd`. Not yet done:

- **Check 4 and check 5.** Two workers with long checks, and Ctrl-C, have not been run.
- **Check 3 end to end.** The watchdog ended an isolated container of the real image 61 s after its
  counter stopped, but no worker has been killed while a live agent was working: every real run
  was over within about a minute and a half.
- **The provider's bill.** The cost is arithmetic against our own price table. Nobody has compared
  it with the figure on the provider's usage page, which is the only check on the table itself.
- **OpenRouter, native Linux, and a dashboard look.** None has been tried.

Treat everything not listed as done as unverified, and expect to fix something.

### Set up

1. The App, the install, the allowlist and `.env` from the "GitHub intake" section of the
   [README](../../README.md), with `GITHUB_WEBHOOK_SECRET`, `FACTORY_GITHUB_OWNER`,
   `FACTORY_API_TOKEN` and `SMEE_URL` set. Store the checks the worker will run, for example
   `pnpm repo:configure --repo owner/name --checks-file ./checks.json`.
2. `pnpm agent:image` builds `agent-factory-agent:1`. It needs the network. Build it again after
   pulling the usage monitoring: the agent's command now starts with the `agent-watchdog` script,
   which only an image built from the current `docker/agent.Dockerfile` has.
3. In `.env`, set `AGENT=claude-headless`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_PATH`, exactly
   one of `FACTORY_ANTHROPIC_API_KEY` and `FACTORY_OPENROUTER_API_KEY` (both set, or neither, stops
   the worker at start; use a dedicated key with a low spend limit), `FACTORY_AGENT_MODEL=claude-sonnet-5-5`
   to pin the model for the run, and, if you want it elsewhere, `FACTORY_WORKSPACES_DIR`. That
   directory must be one the Docker VM can mount and write, because the agent's counter file lives
   under it: under Colima the VM's `mounts` decide. The worker checks this itself at start, see
   [Docker mounts](#docker-mounts). The API reads `.env` too, and without `AGENT=claude-headless`
   there it answers 404 to every run log link.
4. `docker compose up -d --wait postgres && pnpm db:migrate && pnpm dev`, then `pnpm smee` in a
   second terminal and `pnpm worker` in a third. `pnpm db:migrate` matters after pulling: the
   `runs.heartbeat_at` column comes from `20261211000001_run_lease.ts`, a worker on the older
   schema fails at its first claim, and the usage columns come from `20261214000001_run_usage.ts`,
   without which the usage writes fail. For two workers, give each its own id:
   `WORKER_ID=headless-a pnpm worker` and `WORKER_ID=headless-b pnpm worker`. Each worker starts its
   own model proxy before it claims anything.

### Docker mounts

The agent's container sees its control directory through a bind mount of a directory under
`FACTORY_WORKSPACES_DIR`. A Docker VM that does not share that path with the host (under Colima, a
path outside the VM's `mounts`, or `mounts: null`) gives the container an empty directory instead
of an error, and every agent would then be ended by its watchdog after a minute.

So the headless worker checks before it claims anything, right after its model proxy starts: it
writes a sentinel file to a fresh `mount-check-<token>/` under `FACTORY_WORKSPACES_DIR`, runs one
throwaway container of `agent-factory-agent:1` (`--rm`, `--pull never`, `--network none`, the
entrypoint replaced by `test -s`) with that directory mounted the way the agent's control
directory is, and removes the directory again. If the container cannot see the file, the image is
not built, docker is missing or the check takes over 60 s, the worker stops with:

```
The Docker VM cannot see the workspaces directory, or the agent image is missing. See docs/agent_docs/testing.md (Docker mounts).
```

The log line `mount check failed` carries the code: `SENTINEL_NOT_VISIBLE` (the mount is empty),
`125` (docker could not start the container, most often the image is not built: run
`pnpm agent:image`), `ENOENT` (no `docker` on the `PATH`) or `ETIMEDOUT`. For
`SENTINEL_NOT_VISIBLE`, give the VM a mount that covers `FACTORY_WORKSPACES_DIR`, or move that
directory under one it already has. To check by hand, put any file in the workspaces directory,
then `docker run --rm -v "<workspaces dir>:/w" --entrypoint ls agent-factory-agent:1 /w` must list
it.

On a Colima VM with no host mounts, the check ran against the real image and failed as expected
with `SENTINEL_NOT_VISIBLE` in about 2 s, leaving no container and no sentinel. After a mount
covering `~/.agent-factory/workspaces` was added to the VM, it passed at every worker start.

### The checks

Each run's log is `<FACTORY_WORKSPACES_DIR>/run-<runId>/run.log`, by default under
`~/.agent-factory/workspaces`.

1. **A labelled issue becomes a pull request.** Label a small issue (a one-line change) `factory`
   as the owner. The card goes Queued, In progress, then Review. The timeline shows the claim, the
   files the agent read and edited, one `check_ran` per stored check, `Pull request #<n> opened`
   and `The pull request is ready for review`, none of it SIMULATED. On GitHub there is a branch
   `factory/issue-<n>-run-<runId>` and a pull request (not a draft) with the issue's title, a body
   with each check's exit code and `Closes #<n>`, the owner as a requested reviewer, and a commit
   authored by the App's bot. The card has a "PR" chip and the ticket page a "Pull request" link. The run's `repo/` and `publish/`
   directories are gone, and `control/` and `run.log` are there; `grep -c sk-ant run.log` prints 0. The card has a
   usage line, for example `210K tokens · $0.52`: while the agent works it grows and ends with
   `running`, and once the card is in Review the `running` is gone and, normally, there is no `≥`. The ticket
   page lists the run under "Attempts" with its state `exact` and the model ids it used. The
   ids are `claude-sonnet-5-5`, with at most a Haiku beside it; an Opus or Fable entry means the pin
   did not hold. Compare the cost with the figure on the provider's usage page for the key: the
   factory's number comes from its own price table, and this is the first time it meets a real
   bill.
2. **A failing check fails the run.** Store a check that fails, for example `exit 1`, and label
   another issue. The card lands in Failed with `Check "<name>" failed (exit 1)`, and the ticket page offers
   "View log", which opens the log as plain text, and the workspace path with "Copy path". The `repo/`
   directory is still on disk. Nothing was pushed (`git ls-remote origin 'factory/*'`).
3. **A killed worker's run is failed after the lease, and its container stops itself.** Start a
   run whose agent works for a few minutes. Give it real work, such as a feature with several
   files: an issue that asks for `sleep 60` does not do it, because the agent treats the issue text
   as untrusted and skips the command. While it is In progress, `kill -9` the worker's node
   process (`pgrep -f 'node.*src/worker/run-worker.ts'`) and watch `docker ps`. The agent's
   container is gone within about 70 seconds: the watchdog sees the counter stop, ends the command
   after `WATCHDOG_STALE_SECONDS` (60 s, then 5 s of grace before it is killed), and the container is
   removed. The card stays In progress. Start a worker again, or leave a second one running. About
   `RUN_LEASE_MS` (2 minutes) after the last heartbeat, the next sweep (at the new worker's start,
   then every minute) fails it: Failed, with `The worker stopped before the run finished`. Its usage
   line starts with `≥` and its row under "Attempts" reads `at least`, because no final usage was
   written. A container the
   watchdog did not stop shows in `docker ps -a --filter label=agent-factory.managed=1`. The
   cleanup runs when a worker starts and right after a sweep that failed a run, so one that is
   still listed after the sweep failed this run is a bug. A worker killed later, between the push
   and the pull request, leaves the sweep with the same `The worker stopped before the run
finished` and the usage already final (no `≥`), but the branch `factory/issue-<n>-run-<runId>`
   stays on GitHub with no pull request, and a later run pushes to a branch named for its own run
   id. That orphan is known and unhandled until a retry reuses the branch and PR.
4. **Two workers do not fail each other's live runs.** Run `headless-a` and `headless-b`, label two
   issues and give both a `sleep 200` check, so each run outlives the lease. Both reach Review. Each
   worker's heartbeat, every `RUN_HEARTBEAT_INTERVAL_MS` (30 s), is the only thing keeping its run
   alive past 2 minutes while the other sweeps every minute.
5. **Ctrl-C stops the run in flight.** While a run is In progress, press Ctrl-C once in the worker's
   terminal. The container is killed (`docker ps` is empty), the run ends Failed with `Stopped by
the operator`, nothing is pushed, and the worker prints `stopped`. A second Ctrl-C more than a
   second after the first exits at once with status 130 and leaves the run `running` for the sweep.
6. **Closing the pull request moves the ticket.** Merge the pull request from check 1 (approve it
   from another account if the branch rule asks for a review): the `pnpm smee` terminal shows a
   delivery answered 202 and the card moves to Done, with `Pull request #<n> merged`. Close the
   pull request of another run without merging: Failed, with `Pull request #<n> closed without
merging`.
7. **A foreign Host is refused.**
   `curl -i -H 'Host: evil.example' http://127.0.0.1:3000/api/tickets` answers 403, and the same
   request without the header answers 200. The dashboard at http://localhost:5173 still loads.
8. **The container holds a stand-in, never the real key.** While a run is In progress, read the
   agent container's environment:
   `docker exec "$(docker ps --filter name=agent-factory-agent- --format '{{.Names}}' | head -1)" env | grep ANTHROPIC`.
   It shows `ANTHROPIC_BASE_URL` (`http://host.docker.internal:<port>`), the model pin, and the
   stand-in as `ANTHROPIC_API_KEY` (with an OpenRouter key, as `ANTHROPIC_AUTH_TOKEN`, and
   `ANTHROPIC_API_KEY` empty). None of it is your key. Note the port and the stand-in.
9. **A closed stand-in is refused.** After that run ends, with the worker still running, send one
   request to the proxy on the host with the stand-in you noted:
   `curl -i -X POST -H 'x-api-key: <stand-in>' http://127.0.0.1:<port>/v1/messages -d '{}'` answers
   401 (with an OpenRouter key send `Authorization: Bearer <stand-in>` instead). A `GET` to any
   other path answers 403. Neither reaches the provider, so neither spends anything.

### What only the real thing can show

Look for these during the checks above. None is covered by a test. Each says what the first real
runs showed.

- **The real `claude -p` run.** Worked: the agent started, steps appeared on the timeline, and the
  `stream-json` parsing gave the same cost as Claude Code's own result. Not seen yet: a run that
  edits nothing (`The agent changed nothing`) and a stalled or turn-limited run (`The agent hit its
time or turn limit`).
- **The patch export.** Worked: the script in the real image produced patches that opened two
  pull requests. A failure here reads `Publishing to GitHub failed` and the cause is in `run.log`.
  The first pull request also carried a `pnpm-lock.yaml` nobody asked for; the second changed only
  the two files the agent edited. The cause of the stray file has not been found, so look at the
  file list of each pull request.
- **Who owns the mount.** Worked on Colima with a host mount: the agent at uid and gid 1000:1000
  wrote to `<run>/repo`. A native Linux host, where the worker's uid is not 1000, is untried.
- **The control mount and the watchdog.** The worker writes a counter to `<run>/control/alive`
  every 5 s and the container sees it read-only at `/run/factory`. The live runs lasted 12 s to
  about 80 s from queue to last event, and the watchdog never fired in them. Longer runs have not
  been watched, so the counter's lag and the rare empty read (a file just renamed over can show as
  missing for a moment) are still unmeasured. With the counter fed for 15 s and then stopped, an
  isolated container of the real image ended 61 s later and removed itself. A mount the VM does not
  share at all stops the worker at start ([Docker mounts](#docker-mounts)); a mount that is shared
  but slow or flaky would still show as agents ending after about 60 s with `The agent stopped with
an error`. Only the agent container has a watchdog. A check or export container of a killed
  worker is left to a later worker's janitor, which has not been tried against one.
- **Reaching the proxy.** The container reaches the worker's proxy at `host.docker.internal`,
  added with `--add-host ...:host-gateway`, while the proxy listens on `127.0.0.1`. That worked on
  Colima, because its dockerd points `host-gateway` at the host. On native Linux `host-gateway` is
  the Docker bridge's address (usually `172.17.0.1`), which a proxy on `127.0.0.1` does not serve:
  there `FACTORY_MODEL_PROXY_BIND_HOST` must be an address the bridge reaches, such as the
  bridge's own address (it takes any one interface, never a wildcard). That setup has not been
  tried.
- **The model pin.** `FACTORY_AGENT_MODEL` sets `ANTHROPIC_MODEL`, which Claude Code may not apply
  to every call: it can send some to Haiku. In four runs the "Models" column showed only
  `claude-sonnet-5-5`, so the pin held there. The proxy counts and prices whatever arrives. A path
  outside `POST /v1/messages` and `/v1/messages/count_tokens` answers 403: the worker log's four
  `model proxy refused a request` lines were all the requests made by hand in check 9, so no real
  session was refused.
- **The usage line in a browser.** Nobody has looked at the dashboard with these changes. Eyeball a
  card that is `live`, `at least` and `cost unknown` at once, and the attempts table at a narrow
  width.
- **Pinned versions.** The Dockerfile pins Claude Code, corepack and pnpm, but the base image is
  `node:26-slim` by major version with no digest, so a rebuilt image can differ.
- **A git timeout reads `git <subcommand> failed: SIGKILL`**, and killing git does not kill what it
  started.

## Running

```bash
pnpm test                                       # contracts, api unit, web
pnpm test:integration                           # api integration; Postgres must be running
pnpm --filter @agent-factory/api exec vitest run --project unit test/unit/worker-loop.test.ts
pnpm --filter @agent-factory/web exec vitest run test/board-screen.test.tsx
```

Before asking for approval to commit: `pnpm lint && pnpm format && pnpm typecheck && pnpm test`,
plus `pnpm test:integration` when the API changed.
