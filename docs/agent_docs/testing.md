# Testing

## Levels

| Level       | Tool                        | Where                        | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------- | --------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts   | Vitest                      | `packages/contracts/test/`   | The shared zod schemas (error envelope, ids, the run summary's pull request, workspace path and log flag, the usage of a run and of a ticket, the sessions a run has started, a card's `retryable` and `hasMergeConflicts` flags, the event types)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Unit        | Vitest                      | `apps/api/test/unit/`        | Config, the app and its error envelope, the simulated agent, the worker loop, sample issue, agent-name and external-run schemas, the GitHub signature check, the webhook plugin and payload schemas (`pull_request.closed` too), the `pnpm smee` forwarder's missing-channel exit, the session policy and the publish retry policy, the retry route's origin-or-token guard and its refusal error, and the headless adapters: agent prompt (first session and session brief) and stream parser, Docker, git (checkouts, patch, branch fetch, merge commit), GitHub App, sandbox, workspace (claims), run log and its reader, path guard, redaction, heartbeat, SIGINT debounce, host guard, API token, worker runtime, and the usage monitoring (the model proxy, the usage meter and price table, the usage saver, the watchdog and alive counter, container labels and the janitor), and tracing (the span tree, its costs and guard, the Langfuse exporter, the tracing config), and the Telegram bot (its Bot API and GitHub issues adapters, the button codec, the issue text split, the two loops, the runtime's startup checks and the Telegram config) |
| Integration | Vitest + a running Postgres | `apps/api/test/integration/` | Listed under the table                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Web         | Vitest + Testing Library    | `apps/web/test/`             | Board and timeline screens and routes, polling, column grouping (five stages, Review included), formatting, the agent chip and the reported-by label, the card's pull request link, a failed run's "View log" link and workspace path, the usage line, the runs list on the timeline, the sessions line, the session dividers, the Try again button and the merge conflicts badge                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

Integration covers:

- migrations and constraints, intake and dedupe, claiming, the worker, the routes, two real worker
  processes, agent reservation, external claim, steps and finish;
- the signed webhook route, installation intake, the `factory` label trigger,
  `PATCH /api/repos/:repoId/config` and `pnpm repo:configure`;
- the headless run (`github-run*`), the repair loop and its session cap (`github-run-session*`),
  one branch and pull request per issue and the publish retries (`github-run-publish*`,
  `github-run-pull-request`);
- the lease and its sweep, which requeues or fails a run (`run-lease*`, `headless-worker*`), and
  the retry route (`ticket-retry*`);
- the merge conflict badge: the migration (`merge-conflicts-migration`), the ticket flag and its
  conditional flip (`ticket-merge-conflicts`), the check and its one event per flip
  (`merge-conflict-manager`), the worker's timer (`headless-worker-merge-conflicts`) and the board
  and timeline output (`board-merge-conflicts`);
- conflict runs: the route and its refusals (`conflict-run-routes`), the round a retry carries
  (`conflict-run-carry`), the start and publish (`github-run-conflict-*`), the merge on real git
  (`git-merge-*`), the marker check (`conflict-markers`) and the prompt (`agent-prompt-merge`);
- conflict runs: the route and its refusals (`conflict-run-routes`), the round a retry carries
  (`conflict-run-carry`), the start and publish (`github-run-conflict-*`), the merge on real git
  (`git-merge-*`), the marker check (`conflict-markers`) and the prompt (`agent-prompt-merge`);
- the recorded pushed commits, the pull request outcome (`github-outcome`) and the run log route;
- the usage writes and the board's usage totals, orphan-container cleanup and the worker's model
  proxy;
- tracing: the `runs.trace_id` column and its claim (`run-trace-id`), a traced run's spans and what
  they may carry (`github-run-tracing*`), the worker's flush at shutdown (`headless-worker-tracing`)
  and the trace link on the run summary (`run-summary-fields`);
- budgets: the migration (`budgets-migration`), the repo's reserve and release and the run's budget
  writes (`repo-budget*`, `run-budget`), a session's reserve and settle (`budget-manager-*`), the
  sweep's charge for a dead worker (`run-lease-budget`), the pipeline's stops and settles
  (`github-run-budget*`), the configuration route (`repo-config-budget-*`) and the board's output
  (`board-budget`). See [Budget tests](#budget-tests).
- the Telegram bot: its three tables (`telegram-tables*`), the update router and commands
  (`telegram-router`, `telegram-commands`), Create issue and Start build
  (`telegram-create-issue`, `telegram-start-build`, `telegram-build-watch`), the notification loop,
  its cursor and what it may say (`telegram-notifications`, `telegram-notification-cursor`,
  `telegram-notification-content`), Try again from Telegram (`telegram-retry`,
  `ticket-retry-source`), the App-bot sender rule (`github-trigger-app-bot`) and the event reads
  behind the cursor (`event-reads-after-id`);
- the host ask: the request table (`network-requests`), recording refusals and reloading the gate
  (`pipeline-host-ask`, with real 2 s ticks) and the Telegram ask with its buttons
  (`telegram-host-ask`).

`pnpm test` runs the contracts, the api `unit` project and web. `pnpm test:integration` runs the
api `integration` project and needs Postgres already running
(`docker compose up -d --wait postgres`).

`pnpm test:docker` runs the api `docker` project (`apps/api/test/docker/`) on real Docker: what a
run's containers can and cannot reach, the gate's allowlist, the container limits and a smoke run.
It needs Colima and the `agent-factory-agent:3` image and skips, saying why, without them. The
install test is skipped where a container does not trust the registry's certificate (a
TLS-intercepting network). The gate has been seen to answer 502 for an allowed name for its whole
life during a full run; the cause is unknown and it did not reproduce in isolation.

What to assert: the behaviour the spec cares about, not the implementation. A refactor must not
break a test.

## The test database

Integration connects to `TEST_DATABASE_URL`, by default
`postgres://agent_factory:agent_factory@127.0.0.1:5432/agent_factory_test`. The compose init
script creates `agent_factory_test` beside the dev database, so the suite never touches dev data.
CI sets the same variable against its Postgres service.

A file that needs the schema calls `useMigratedDatabase()`
(`apps/api/test/support/integration-db.ts`). It returns a `Knex` handle, empties the tables that
exist, rolls back and re-migrates before the file's first test, empties every table (`TRUNCATE ... RESTART IDENTITY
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
  sandbox, git, GitHub, model access, janitor and log) with every call recorded, over `BASE_COMMIT`,
  `TREE_HASH`, `MERGE_COMMIT`, `DEFAULT_BRANCH`, `ISSUE`, `PULL_REQUEST` and `BOT`. The model access
  port opens an empty session and the janitor finds nothing, so a test that needs usage or
  containers overrides them. Its git port has no remote branch and its GitHub port no pull request.
  `fake-workspace-dirs.ts` gives the workspace port the five directories of one claim without
  touching a disk. `fake-moving-branch.ts` is a default branch that gains a commit after the run's
  checkout, to prove the publish branch starts at the commit the checks ran on.
- `fake-branch-remote.ts` and `fake-pull-requests.ts`: what a test hangs on the git and GitHub
  ports when it needs a branch or a pull request that already exists. `fakeBranchRemote` is one
  branch with a commit graph behind it and accepts a push only if it fast-forwards, as a push
  without force does, so a test cannot pass by overwriting the branch. `fakePullRequests` answers
  as GitHub does: the newest pull request for a branch in any state, a description replaced in
  place, a reopen refused with 422 once the branch is gone.
- `fake-waits.ts`: `instantWait` and `recordingWaits()` stand in for the publish backoff. Neither
  waits; `recordingWaits` keeps the delays the pipeline asked for. `publish-retry-fixtures.ts` has
  `BACKOFF_MS` and `failing({ times })`, a push or pull request call that rejects its first calls.
- `publish-branch-fixtures.ts` and `publish-interruption-fixtures.ts`: `publishContext` builds a
  claimed run that follows an earlier run of the same ticket, to publish on its own; `CAUSES` are a
  stop and a lost lease (the sweep takes the run), and `interruptedAfter` lands one while a given
  call is awaited.
- `session-loop-fixtures.ts`: `briefRecordingAgent` is an agent that keeps every brief it was given
  and answers from a list, `checksReturning` and `patchesExported` script the sandbox, and
  `checkFailing` is a check that exited 1 with a given output tail.
- `github-run-fixtures.ts`, `headless-worker-harness.ts` and `headless-worker-fixtures.ts`: a
  headless run through the real managers and the fake ports (`runHeadless`, `runScenario`,
  `claimConfiguredRun`), and the worker loop with `TEST_INTERVALS` far shorter than production's
  (`useHeadlessWorkers`, `queueRun`, `blockingAgent`). `WAIT_TIMEOUT_MS` is 5 s and `TEST_TIMEOUT_MS`
  20 s. `run-lease-fixtures.ts` has `startHeadlessRun`, `setHeartbeatAge`, `LEASE_MS`, and `startExpiredRun`
  (a claimed run whose heartbeat is 3 minutes old, optionally with every session used).
- `git-fixtures.ts`, `stub-git.ts` and `hostile-patches.ts`: real git. `useGitSandbox()` makes a
  bare remote with a seed commit and clones of it, so the git adapter runs real `git`.
  `useStubGit()` puts a `git` that sleeps `STUB_SLEEP_SECONDS` on the `PATH`, to prove the timeout.
  `cloneMain` clones the remote's base branch into the sandbox's work directory.
  `git-commit-fixtures.ts` builds commits from trees alone in the sandbox's base clone, and
  `env-logging-git.ts` is a `git` that logs each call's arguments and `GIT_CONFIG_*` variables
  before it runs the real one.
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
  and final usages for a run through the agent phase; `seedTicket` puts a ticket's runs through
  the real usage writes, and `readBoard` and `readTimeline` read the API.
- `watchdog-harness.ts`: `useWatchdogHarness()` runs `docker/agent-watchdog.sh` against a counter
  file the test controls and reports the exit code, the time and stderr; it kills whatever a test
  leaves running.
- `github-outcome-fixtures.ts`: `pullRequestClosed` and `closePullRequest` build and deliver a signed
  `pull_request` `closed` payload for a `factory/issue-` branch; `seedReviewTicket` leaves a ticket
  in Review with the run that opened the pull request, `seedRetryRun` adds the later run of the
  same ticket that holds the same pull request number, and `seedOtherRepoRun` one in another repo.
- `ticket-retry-fixtures.ts`, `ticket-retry-request.ts` and `ticket-retry-race.ts`:
  `seedRetryableTicket` leaves a failed ticket whose run used every session, with one option per
  condition a test can break; `postRetry` sends the request with `DASHBOARD_HEADERS` (the dashboard's
  own origin, no credential) or `TOKEN_HEADERS`; `retryTwiceAfterBothReadTheTicket` holds two retries
  at the run insert, so the unique index, not timing, decides.
- `agent-prompt-fixtures.ts`, `sandbox-check-fixtures.ts`: `sessionBrief`, `promptFor` and
  `blockBetween` build a prompt for a brief and read a delimited block out of it; `checkInput` is a
  check request for the sandbox adapter.

The unit tests that run real git have no timeout of their own, so Vitest's default 5 s applies. On a
loaded machine one can exceed it: rerun the file alone before reading it as a failure.

### Telegram helpers

No test reaches Telegram or GitHub's issues API. The adapter tests replace `fetch`; the manager
tests replace the two ports (`entities/telegram.ts`).

- `fake-telegram.ts`: `createFakeTelegram` is a `fetch` that answers the Bot API from a scripted
  reply and records every call; `setupTelegramBot` builds the real adapter over it; `failureOf`
  returns what an attempt rejected with. `BOT_TOKEN` and `BODY_SECRET` are canaries: a test asserts
  neither reaches an error, a log line or a message.
- `fake-telegram-port.ts`: `createFakeTelegramPort` is the bot's Telegram port without a network. It
  records what the bot said, in order, with the buttons; a failure it is told to throw is consumed
  by the next `answerButton` only, so one update can break and the next be seen handled.
- `fake-github-issues.ts` and `github-issues-setup.ts`: `createFakeGithubIssues` is the GitHub issues
  port. `createIssue` and `addLabel` answer from a script, one entry per call (`done`, `refused`,
  `unknown`, or `'throw'` for a rejection); past its end every call succeeds, and every call is
  recorded, so a test can assert GitHub was never reached. `setupGithubIssuesApp` builds the real
  adapter over a fake `fetch`.
- `telegram-bot-harness.ts`: `createBotHarness` is one bot over both fakes. Each update sent gets the
  next `update_id` unless the test names one (that is how a redelivery is made). `OWNER`,
  `OWNER_USER_ID`, `STRANGER_USER_ID` and `GROUP_CHAT_ID` name the senders. The Start build watch
  runs with `WATCH_TIMEOUT_MS` of 3 s and `WATCH_INTERVAL_MS` of 5 ms, so no test waits out a real
  minute.
- `start-build-fixtures.ts`: `createStartBuildScenario` is a connected repo with one draft already
  turned into issue 42, as Create issue leaves it, and its Start build button.
- `notification-fixtures.ts`: `seedNotifiable` leaves a failed ticket (issue 12 of
  `factory-owner/gamma`), `insertNotifiableEvent` adds an event that is already past the settle
  window (pass `new Date()` for one inside it), `startNotifiedBot` returns a bot whose cursor sits at
  the newest event, as after a first start, and `notifyOwner` runs one notification pass.
- `telegram-table-fixtures.ts`: `daysAgo`, `insertRepoId`, `insertTicketId`, `insertDraftRow` and
  `insertEventRow` write rows with explicit times, so a test places a row inside or outside the
  retention window or the settle window without sleeping.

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
  snapshot, and a relabel retry gets a fresh session budget; a relabel from `review` is ignored and
  keeps the snapshot; a failed ticket another delivery already requeued is left alone.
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

- `agent-prompt*.test.ts`: the issue sits in one pair of delimiters, the instructions outside it,
  and a delimiter inside the title or body is escaped, so the issue cannot close its own block. A
  first or restart session gets exactly the prompt written before sessions had a brief; a retry
  says how the previous session ended, before the untrusted issue; a repair names the failed check
  and wraps its output in a pair of delimiters of its own. The delimiters are escaped to their
  entity form in the output, the check name and the issue alike, and the output is cut to its last
  `CHECK_OUTPUT_TAIL_CHARACTERS`, so a delimiter cut in half cannot close the block.
- `claude-stream-parser*.test.ts`, `headless-agent-*.test.ts`: a `stream-json` line becomes a
  `file_inspected` (`Read`, `Glob`, `Grep`) or `edit_prepared` (`Edit`, `Write`) step; `Bash`,
  unknown tools and anything malformed are not steps. The container gets only the environment its
  model session built (the proxy address and the stand-in, never the real key), the command runs
  under `agent-watchdog` and is an argv array, a clean exit succeeds, a timeout or `error_max_turns` is the limit
  message, any other failure is the error message, and no stream text reaches the outcome. The
  adapter builds the prompt it gives `claude` from the session brief (`headless-agent-adapter.test.ts`);
  the simulated agent ignores the brief.
- `docker-adapter*.test.ts`, `line-splitter.test.ts`: one throwaway container with the fixed flags,
  environment values passed through the child's environment and never argv, a timeout or an abort
  runs `docker kill` and a container that ignores it is sent SIGKILL, and lines split across
  chunks, CRLF endings and multi-byte characters come out whole while an oversize line is cut.
- `git-adapter*.test.ts`, `git-patch-paths*.test.ts`, `github-path-guard.test.ts`: real git. Hooks,
  fsmonitor and credential helpers are off, the token travels as an extra header and is never in
  `.git/config`, a URL or an error, the developer's `GIT_*` variables and global config are
  scrubbed, a timeout or an abort kills git, and the patch parser reports every path git would
  stage, quoted, renamed and framed ones included, so the `.github/` guard cannot be walked around.
- `git-adapter-checkouts`, `-apply-patch`, `-fetch-branch`, `-merge-commit`, `-changed-paths-head`,
  `-push`: `cloneLocal` clones the host-only base clone with `--no-hardlinks`, so the checkout
  shares no object file with it, leaves a clean detached HEAD at the commit and rejects a commit the
  source lacks and a value that is not a full object id; `applyPatch` returns the tree it made, leaves
  the change staged with HEAD unmoved and fails a patch that does not apply with a generic error;
  `fetchRemoteBranch` returns null for a branch the remote lacks and the tip for one it has (a slash
  in the name is fine, a longer name ending the same way is not mistaken for it) and rejects when
  the remote cannot be reached; `createCommitFromTree` makes a commit with the given tree, the exact
  parents in order, the given author and message, and moves no branch, HEAD or index;
  `treeOfCommit` returns a commit's tree; `changedPaths` compares the base with a given head;
  `pushCommit` pushes `<sha>:refs/heads/<branch>` and nothing that forces, and rejects a commit that
  does not contain the branch's tip.
- `github-app-*.test.ts`: the App JWT, a one-repository installation token (contents, pull requests
  and issues), the default branch, the bot identity, reading an issue (`fetchIssue`: title, body and
  state), looking a pull request up by branch (`findPullRequestByBranch`: every state, the newest by
  number, merged when GitHub gives a merge time, null when there is none), opening one, updating one
  (`updatePullRequest`: the body only, and the state too when it reopens) and requesting the review;
  every request has a timeout and takes the run's signal, and no error carries the JWT, the key, the
  token or a response body.
- `sandbox-adapter*.test.ts`, `patch-collector.test.ts`: a check and the patch export each run in
  their own container with no environment, and the export is refused one byte past
  `EXPORT_PATCH_MAX_BYTES`. A check returns the last characters of its output, stdout and stderr in
  arrival order, cut through a line when it must be and empty when it printed nothing; the log gets
  all of it (`sandbox-adapter-check-output.test.ts`).
- `workspace-adapter*.test.ts`, `run-log-adapter*.test.ts`, `run-log-reader-adapter.test.ts`,
  `redaction.test.ts`: directories and the log are owner-only, each claim has a directory of its own
  and the claims of a run share one log, a claim number is validated and a path-traversal one never
  reaches a path, `resetCheckout` empties one checkout and leaves the other claims, the log,
  `control/` and `publish/` alone and rejects a claim that was never prepared (it makes no claim
  directory), `remove` deletes every claim directory and those of the layout from before claims, and
  keeps the run directory, its log and anything else in it, retention removes run directories past the age and follows no symlink, the
  log redacts every registered secret and token shape before it writes (a secret registered later
  applies to later lines only) and `redact` does the same to a text without touching the disk, and
  the reader serves only an absolute path inside the workspaces directory.
- `session-policy.test.ts`, `publish-retry.test.ts`, `add-model-usage.test.ts`: the fixed
  messages that open and end a session and the failure texts; the publish backoff, one wait
  between each pair of tries, and `abortableSleep` ending at once or early when its signal aborts;
  `addModelUsage` adds two usages, lists each model once, sorted, and changes neither input.
- `same-origin-or-token.test.ts`, `retry-refused-error.test.ts`: the retry route's gate, on its own
  without the global guards, lets through the API token (a foreign `Origin` beside it included) and
  an `Origin` of the API's own host (a wrong token or same-origin Fetch Metadata beside it
  included); it answers 401 with the fixed message for no headers, a wrong token, an `Origin` of
  another host or port, `null`, an empty or non-URL `Origin`, and an own-host `Origin` that Fetch
  Metadata marks cross-site. With no token configured, `Bearer null` and an empty token get 401 and
  its own `Origin` passes. The refusal error carries its code, status and message.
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

- `github-run.test.ts`, `-agent`, `-checks`, `-github-dir`, `-base-commit`, `-export-order`,
  `-publish`, `-publish-failures`: a repo with no checks fails before any spend; each failure ends
  the run with its fixed message and puts the cause in the log only; the agent's steps and each
  check are events of the worker, never simulated; the first failing check ends the session and a
  check that could not run ends the run, as another session could not fix that; the patch is
  exported before the first check; a blank patch is retried and the run gives up at the cap; gate
  one refuses a patch that renames a file out of `.github/` or edits `.GitHub/` before the publish
  clone, and gate two refuses a commit whose changed paths hold `.github/` in any spelling before
  the push; a commit that differs from the base in no path fails as changed nothing; the publish
  clone is cut from the commit the checks ran on even if the default branch moved; the session
  checkout is recorded as the workspace and removed after success, and kept after every failure.
- `github-run-prepare.test.ts`: the workspace is prepared for the claim number the run is on; the
  issue is fetched once, after the token is minted and before anything is cloned, and its current
  title and body are stored and handed to the agent, leaving alone labels a webhook stored
  meanwhile; a closed issue fails before any agent call or model session, and one that cannot be
  fetched fails with the clone message, the cause in the log only; the default branch is cloned
  into the host-only base clone, both checkouts are cut from the commit taken there, and the branch
  is named after the issue alone and recorded.
- `github-run-sessions.test.ts`, `-session-cap`, `-session-checkouts`, `-session-kept-work`: a failed
  check is repaired by a second session and an agent that changed nothing is retried; the check
  output reaches the prompt redacted and never the timeline; a change under `.github/` ends the run
  at once; the checks run in a fresh checkout of base plus the patch, and a repair starts from base
  plus the previous patch only; three sessions per run is the cap, shared by every kind of failure,
  and the run then fails with `Gave up after 3 agent sessions`; a restarted claim labels its first
  session `restart`, and a session writes nothing after the sweep requeued its run, not even a check
  event; the work a time limit left behind starts the retry, survives a later session that exports
  nothing, and is never checked or published when every session hit the limit; the retry still
  happens when that export fails, a plain agent error keeps nothing, `.github/` in the kept work
  ends the run at once, and a stop during the export ends it as stopped by the operator.
- `github-run-publish-branch.test.ts`, `-publish-final`, `-publish-retry`, `-publish-retry-state`,
  with `fake-branch-remote.ts`: the first publish creates `factory/issue-<n>` from the base, a later
  run merges onto the branch it finds, and the pushed tree is exactly the one the checks ran on; a
  branch with commits the factory did not make is refused and not retried; a crash between recording
  a commit and pushing it does not block the next run, and a push that landed but timed out is
  recognised; a failing push, pull request or review request is tried again, at most three tries,
  and a pull request opened (or reopened) by an earlier try is still recorded as opened (reopened);
  a change under `.github/`, a commit that changes no path and a tree other than the tested one fail
  on the first try, while a publish clone that cannot be made is retried; every try starts from an
  empty publish directory, does not commit twice when an earlier push landed, does not go on once
  the sweep has taken the run, and a stop during the wait ends the run as stopped by the operator.
  A stop or a lost lease that lands in the wait before the next try ends the run before any git or
  GitHub call (`-publish-attempt-start`). A retry builds on a commit it finds on the branch only
  when that commit is the factory's and carries the tested tree (`-publish-tip-reuse`).
- `github-run-pull-request.test.ts`, `-publish-clearance`, with `fake-pull-requests.ts`: the first
  publish opens a pull request, a later run updates the open one and reopens a closed one (opening a
  new one when GitHub refuses the reopen; any other reopen failure is retried and opens no second
  pull request, `-pull-request-reopen`), a merged one fails the run at once, with no push, no
  reopen, no wait and no second try, a pull request opened before a crash is found by its branch,
  and a ticket whose earlier pull request used a run-id branch gets a new one; every pull request
  write is cleared against a stop and a lost lease right before it, so nothing is pushed when one
  lands while the lookup before the push is awaited, neither lands while the lookup after the push
  or a refused reopen is awaited, and no review is requested when a stop lands while the pull
  request is opened.
- `github-run-outcome-during-retry.test.ts`, with `outcome-during-retry-fixtures.ts`: a pull
  request merged by hand while a retry runs leaves the ticket `done`, and the retry pushes nothing
  and fails with the fixed publish message; one closed between the retry's reopen and its success
  leaves the ticket `failed` and retryable, not in review. `run-end-stage.test.ts`: a run's failure
  and its success move the ticket only out of `in_progress`, and still write the run and events.
- `github-run-stop.test.ts`, `github-run-lease.test.ts`: a stop (operator) or a lost lease at each
  phase (first clone, agent, check, export, publish clone, commit, push, pull request) ends the run
  without the next side effect: nothing is pushed or opened after it.
- `github-run-lock-order.test.ts`: with `query-capture.ts`, no agent step sits inside a transaction
  that writes the run, and the run row is written before the event in every session, check and
  success transaction and when the run gives up.
- `run-lease.test.ts`, `run-lease-sweep.test.ts`, `-requeue`, `-give-up-guard`,
  `-sweep-rollback`, `run-lease-migration.test.ts`, `run-renew-timeout.test.ts`: renewal and finish are fenced on
  `worker_id` and `running`; the sweep requeues a run whose heartbeat is 3 minutes old while it has
  sessions left, ending its session and recording `run_requeued`, and a worker claims it again and
  restarts it; it fails the run at the cap with the session ended, one `run_finished` and the
  ticket failed, and a fourth session is never claimed; usage stays complete for a run that died
  before the agent started or after its final usage, and turns incomplete once a session lost its
  usage; it leaves a recent beat, a null beat and a `claude-code` run alone, gives each expired run
  to exactly one of two concurrent sweeps, skips a row another transaction holds, leaves a run that
  is no longer running alone, rolls back whole when recording `run_finished` or `run_requeued`
  fails, and cuts the old owner off; a renewal on a locked row rejects within
  `RUN_RENEW_QUERY_TIMEOUT_MS` instead of hanging.
- `headless-worker*.test.ts`: the worker sweeps when it starts and on its interval, claims only
  runs reserved for `claude-headless`, requeues an expired run that appears after it started, fails
  an expired run of another worker that has no session left as soon as it starts, stops its agent
  when the heartbeat finds the lease lost, keeps working through renewals that throw, fails the run
  in flight as stopped by the operator when told to stop and resolves only after the renewal in
  flight settles, and removes the checkouts (never the logs) of the ticket's earlier runs before a
  run and the workspaces past the retention once, when it starts.
- `github-outcome.test.ts`: a merged pull request on a `factory/issue-` branch moves the ticket to
  Done and a closed one to Failed, each with one event and the run left as it was; the event goes on
  the ticket's latest run when a retry shared the pull request, and never on a later run of another
  repo with the same number, whose ticket stays in review; a redelivery records one event; another branch, an unknown number,
  another repo's number and an unreadable payload change nothing; a relabel after a closed PR
  queues a new run.
- `run-pushed-commits.test.ts`: `appendPushedCommit` records commits in order and a commit once,
  and returns null and records nothing for another worker or a run no longer running;
  `findPushedCommitsForTicket` lists the commits of every run of the ticket and of no other.
- `run-sessions-migration.test.ts`, `event-types-migration.test.ts`: the session columns arrive with
  their defaults, refuse null and go on the way down; the `events.type` check accepts every event
  type the contracts know and refuses one nobody declared; with no rows of the new types `down`
  brings the old check back, which still accepts the 11 earlier types and refuses a new one, and
  `up` widens it again; with such a row `down` throws, naming the count, and keeps the row and the
  wide check.
- `ticket-retry*.test.ts`: a retry queues a headless run with a fresh session budget, moves the
  ticket to `queued` and records `dashboard` as who queued it; an unknown ticket is refused as not
  found and writes nothing; two retries at once queue one run; the refusals come in a fixed order
  (not `failed`, not the headless agent, repo disconnected, the daily limit, a run already active),
  each reported once the one before is fixed. Through the route: 202 with the new run id to a
  request from the dashboard's `Origin` or with the API token, 202 for the dashboard even with a
  wrong token, and 401 with neither (a wrong token and no `Origin` included), before the ticket is
  looked up; 403 for a foreign or `null` `Origin` or a cross-site Fetch Metadata header, the API
  token beside it or not; 409, 429, 400 and 404 for their causes; with no `FACTORY_API_TOKEN` the
  dashboard's own `Origin` still gets 202, and no authorization header, `Bearer null`, an empty
  token or the bare scheme gets 401.
- `run-log-route.test.ts`: the log is plain text, never sniffed or cached, markup served as bytes; a
  deleted file, no stored path and an unknown run are 404 without naming the path; a bad id is 400;
  a path outside the directory, a symlink, a sibling directory that shares the prefix and a pipe
  are refused; a request from another `Host` is refused; an API started with `AGENT=simulated`
  serves nothing.
- `repo-config-auth.test.ts`: `PATCH /api/repos/:repoId/config` is 401 without the right token,
  before it validates the body, and is closed when no `FACTORY_API_TOKEN` is set; reads need no
  token.
- `run-summary-fields.test.ts`, `board-routes.test.ts`: a run on the board carries its pull request,
  its workspace path, whether it has a log and the sessions it started (zero before the first),
  never the log path itself; a simulated run carries none of the first three. A failed headless
  ticket is `retryable` on the board and on its timeline, and a failed simulated one, one in review
  and one with no run are not, and a failed headless ticket is retryable with one or two of its
  sessions started as well as with all three. `run-find-by-ticket.test.ts` returns a ticket's runs newest first.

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
- `run-usage-sessions.test.ts`: a second session adds to the first, a second start keeps a cost
  that is unknown instead of zeroing it, and the time the first session started is kept.
- `github-run-usage*.test.ts`: the agent phase stores `agent_started_at` before the agent runs and
  the final usage after; a lost lease before the start closes the session and runs nothing; a
  session that cannot open fails the run without a close; one that cannot close keeps the outcome and
  writes no final; a failed save is logged and changes nothing; the stand-in is redacted from the
  log; the final save waits for a live save in flight.
- `board-usage.test.ts`, `board-usage-state.test.ts`, with `board-usage-fixtures.ts`: a card totals
  its runs, flags `atLeast` and `costUnknown`, and has no total when no run reached the agent; the
  timeline lists the runs newest first; the SQL `atLeast` of every combination of final write,
  unknown calls, status and the incomplete mark agrees with `usageStateOf`, and `live` is a running
  run with no final write (a running run marked incomplete is both); a run marked incomplete stays
  `atLeast` for good; and, with
  `query-capture.ts`, the board costs the same number of queries for 1 ticket and for 20, with exactly one aggregate query.
- `headless-worker-proxy.test.ts`: the worker starts the proxy before it claims, stops it after the
  run in flight and not before, and when the proxy cannot start it fails at once, claiming and
  sweeping nothing.
- `orphan-containers*.test.ts`, `orphan-selection.test.ts`: the containers of failed, finished,
  missing and stale runs are removed and one of a running run with a fresh heartbeat is kept; at
  start the worker also removes the containers labelled with its own id; it cleans again after a
  sweep that requeued a run; it claims nothing until that cleanup is done, and a cleanup that fails
  is only logged; a container labelled with a worker that no longer owns its run is an orphan; the
  selection reads every run in one query and never writes.

## Tracing tests

Nothing here needs Docker, a Langfuse or a model key. The span tests keep spans in memory
(`trace-capture.ts`: `captureTraces()` is the real OpenTelemetry adapter over an in-memory
exporter); the adapter tests send the real OTLP request to `fake-langfuse.ts`, a local HTTP server
that `accept`s, `refuse`s with a body nobody should log, or never answers (`hang`). That fake is
the only stand-in for Langfuse, so it shows what the exporter sends, not what Langfuse does with it
(see [Tracing (manual acceptance)](#tracing-manual-acceptance)).

Unit tests, no database:

- `claim-trace-tree.test.ts`: a run is claim, then session, then its model calls and checks, then
  publish; a repair run has a second session of kind `repair`; two claims of one run are sibling
  claim spans in one trace; ending the claim closes a session that is still open; a trace id is 32
  lowercase hex digits, a new one each call.
- `claim-trace-costs.test.ts`: a priced call carries its tokens, model and cost; an unknown-price
  call carries no model name and no cost, and a call whose usage was not read carries neither usage
  nor cost; the session, claim and trace totals are metadata, never a cost field; a session with an
  unknown call or a lost final write, and a trace that is not `exact`, are marked cost incomplete.
- `claim-trace-guard.test.ts`: a span processor that throws never reaches the caller; a claim whose
  outcome cannot be described is still ended; no exported attribute is free text.
- `claim-outcome-guard.test.ts`: an outcome that cannot be worked out is reported as a worker
  error, logged with the fixed message and no error text, and a lost lease is `lease_lost`.
- `otel-run-tracing-shutdown.test.ts`: a span processor that never finishes holds shutdown for its
  bound and no longer, and one that finishes at once leaves no timer behind.
- `langfuse-tracing-adapter.test.ts`: spans go to `/api/public/otel/v1/traces` with Basic auth; a
  base URL with a trailing slash gives the same path; a refusing Langfuse logs a fixed message and
  nothing it said; a hanging one cannot hold shutdown past its bound, recording never waits for it
  (nothing is awaited while it hangs), and what the exporter holds stays within the queue bound.
- `config-tracing.test.ts`: no Langfuse variable means tracing and links are off, blank counts as
  unset, the three worker variables are all or none, a project id needs a base URL, a base URL that
  is not http or https is refused, and a headless worker with links but no keys refuses to start.
- `config-tracing-link-parts.test.ts`: a base URL with credentials, a query or a fragment, and a
  project id with anything but letters, digits, `-` and `_`, are refused, and the message never
  echoes the value; a base URL with a path and a cuid-like project id are kept.
- `worker-runtime-tracing.test.ts`: a headless worker without Langfuse hands out no trace id, and
  with it does; the secret key is on the run log's redaction list; a simulated worker is not
  stopped by links alone; the run log link in a trace uses `localhost` and the API port.
- `model-proxy-call-handoff.test.ts`: each metered call reaches `onCall` with its times, model,
  tokens and cost, after `onUsage` has it; a call whose usage cannot be read arrives as unknown;
  an `onCall` that throws changes nothing the agent sees.

Integration tests (Postgres):

- `run-trace-id.test.ts`: the migration adds a nullable `trace_id` that takes only 32 hex digits; a
  claim stores its trace id, a later claim keeps the first, and a claim without tracing neither sets
  nor erases it.
- `github-run-tracing.test.ts`: a passing run is one claim, one session with its calls and checks,
  and publish; a run whose check fails once has a repair session; a run claimed without a trace id
  records nothing; a lost lease ends the claim as `lease_lost`, with the spans of the work done; a
  tracer whose every method throws, or whose claim cannot start, leaves the run's outcome and
  events unchanged and logs only the fixed `tracing failed`.
- `github-run-tracing-outage.test.ts`: the real adapter against `fake-langfuse` in `hang` and in
  `refuse` mode, with an export under way during the run: the run's outcome and timeline equal
  those of the same run with tracing off, the pipeline logs nothing, only a span count reaches the
  adapter's log, and `shutdown()` returns before its hard bound.
- `github-run-tracing-allowlist.test.ts`: a fake secret and the issue's title and body are planted
  in the issue, the agent's log, its final message and errors and a failing check's output; none
  of them is in any exported span, nor in the bytes sent to `fake-langfuse` (which also hold span
  links, the resource and the scope).
- `headless-worker-tracing.test.ts`: a worker's claim stores a trace id, and the worker flushes its
  traces after the proxy has stopped, on the normal path and when its loop throws.
- `run-summary-fields.test.ts`: `traceUrl` is null without Langfuse configuration or without a
  trace id, and otherwise `<base>/project/<project id>/traces/<trace id>` with no doubled slash.

The contract (`packages/contracts/test/ticket.test.ts`) takes `http` and `https` trace links and
null, and refuses `javascript:` and anything that is not a URL. `run-links-trace.test.tsx` (web)
shows "Open trace" in a new tab beside "View log", shows nothing without a trace, and never turns a
`javascript:` URL into a link.

## Budget tests

Nothing here needs Docker, GitHub or a model key. The proxy tests use the fake upstream
(`fake-anthropic.ts`), and the pipeline tests use fake run ports and a scripted model access
(`session-budget-fixtures.ts`): they show what the factory does with a refusal or a cost, not what
Claude Code does when a call is refused (see [Budgets (manual acceptance)](#budgets-manual-acceptance)).

Unit tests, no database:

- `budget-policy.test.ts`: the defaults ($2 a run, $25 a month, $0.25 minimum reservation); a
  repository's own cap or budget replaces its default; `sessionShare` splits a $2 cap across three
  sessions, lifts a share under the minimum to the minimum, is null under $0.25 or past the last
  session, and gives the last session what is left; `reservationLimit` names the repo only when it
  gave less than the share; `sessionCharge` charges the known cost, the whole reservation when
  the final is lost or the cost unknown, at least the reservation after an unreadable call, and an
  overshoot in full; the five fixed failure messages; `currentBudgetMonth` is the UTC month.
- `model-proxy-allowance.test.ts`: a call is refused (403) once the session's cost reaches its
  allowance, and not below it; an unreadable reply spends the allowance; a session that was never
  refused closes with `refusal: null`, even when its last call crossed the line; an allowance of
  nothing refuses the first call; an unpriced model is refused before it is forwarded; the first
  refusal is the one kept; `count_tokens` ignores both the allowance and the body policy.
- `model-proxy-clamp.test.ts`: the next call's `max_tokens` is lowered to the output the allowance
  left can pay for; a call it cannot pay a useful reply for is refused as `allowance_spent`; a body
  the proxy cannot read gets a 400 and no refusal on the session.
- `proxy-body-policy.test.ts`: `max_tokens` is lowered to the least of the ask, the per-call cap and
  what the remaining allowance pays for at the dearest output rate (the tier rate counts),
  `thinking.budget_tokens` is refitted below it and never under its minimum, a body that already
  fits is forwarded byte-identical, a model with no price is refused whatever else the body says,
  and a body with no model, no numeric `max_tokens`, or no JSON is refused as unreadable.
- `repo-budget-view.test.ts`: the board's view of a repository's month, against the default or its
  own budget; another month's counters read as 0; `usedUp` once less than $0.25 is left.

Integration tests (Postgres):

- `budgets-migration.test.ts`: the ten columns on the right tables, sized like `runs.cost`; a
  new repo and run get the defaults; the `budget_limited_by` check, and the three reservation
  columns all null or all set; decimals read back as numbers; `down` drops every column.
- `repo-budget.test.ts`, `repo-budget-release.test.ts`: a reserve takes the wanted amount or what
  is left, counts reservations as committed, refuses under the minimum, truncates to the column's
  scale, and starts the counters over in a new month; a release moves reserved to spent, never takes
  reserved below 0 and leaves another month alone; two reserves at once never exceed the budget, and
  a reserve that waited on the row lock sees what the holder committed.
- `run-budget.test.ts`: a run starts uncapped and uncharged; the first cap snapshot is kept;
  reservation and charge round-trip and charges add up; a charge with no open reservation, a lost
  lease and a finished run are not written; `chargeExpiredReservation` charges the whole
  reservation once, and a run with none open, or no longer running, is left alone.
- `budget-manager-reserve.test.ts`, `budget-manager-settle.test.ts`: a session's reserve is its share,
  or the repo's remainder marked `repo_budget`; `run_cap_used`, `repo_budget_used` and `lease_lost`
  leave nothing reserved; a second reserve over an open one throws; two runs at once cannot exceed
  the repo budget; a settle charges the run and moves the repo, and writes nothing once the lease is
  lost; a second settle of one reservation returns false and leaves the run's charge, the repo's
  spent and another run's reserved as they were; the sweep's settle releases the repo, and refuses
  a run read before its reservation opened.
- `run-lease-budget.test.ts`: the sweep charges a dead worker's open reservation and releases the
  repo when it requeues a run and when it gives up on one; the restart claim still has room to
  reserve; a stalled owner's late settle is refused, so the sweep's charge stands; the charge rolls
  back with the run when the sweep fails after it.
- `github-run-budget.test.ts`: a session whose share is spent, with sessions left, keeps its patch
  and starts the next; the last session's spent share ends the run with the run-cap message; a repo
  out of budget ends the run before the agent opens; a refusal ends the session with the budget
  failure and not `agentError`; an unpriced model ends the run at once; a session that crossed its
  allowance but was never refused publishes; the proxy is opened with the reserved allowance.
- `github-run-budget-settle.test.ts`, `github-run-budget-settle-retry.test.ts`: every reservation is
  settled once (two sessions charged what they cost, nothing left reserved); a session whose model
  access never opened is charged nothing, one whose close failed is charged its whole reservation,
  and an agent that throws is charged what its session cost; a lease lost after the reserve leaves
  the reservation to the sweep; a settle that throws once is retried and charges exactly once, one
  that committed before it threw is retried and changes nothing the second time, and one that
  throws every time gives up after its attempts and the phase still returns.
- `repo-config-budget-routes.test.ts`, `repo-config-budget-limits.test.ts`: the PATCH sets and
  resets a cap and a budget (null is the default), changes one field and leaves the other, the
  allowlist and the checks alone, and takes all of them in one request; the accepted range is
  $0.25 to $100 and $0.01 to $1000, in whole cents.
- `board-budget.test.ts`: `GET /repos` carries each repo's budget (its own or the default, what is
  reserved, last month's spend as 0); a card's current run carries its cap, and a simulated run, or
  one that never reserved, has none.
- `github-run-lock-order.test.ts` was updated: a session's reserve and settle write the run row
  and the repo's counters and no event.

The contracts (`repo.test.ts`, `ticket.test.ts`) take a repo's budget and a run's `runCap` (null
when it never reserved), and refuse a repo without a budget, a budget of 0 or less, a negative
spend or reservation, and a cap of 0, a negative cap or a string. Web tests: `budget-level.test.ts` (normal below 80 percent, near from there, used
at the limit or past it), `budget-strip.test.tsx` and `budget-strip-polling.test.tsx` (one row per
repo whatever the filter says, "used up" below $0.25 left, its own loading, empty and error states,
a changed spend after one poll), and `run-cap-meter.test.tsx` ("$0.43 of $2.00 this run", "≥" for a
lower bound, "cost unknown" with no bar, a retry starting the bar over).

## Telegram tests

Nothing here needs a Telegram bot, a GitHub App or a model key. The unit tests stand in for the two
HTTP APIs with a fake `fetch` (see [Telegram helpers](#telegram-helpers)); the integration tests
run the real managers and Postgres against the two fake ports. The fakes show what the bot sends
and asks for, not what Telegram or GitHub does with it (see
[Telegram (manual acceptance)](#telegram-manual-acceptance)).

Unit tests, no database:

- `config-telegram.test.ts`: `loadTelegramConfig` returns null when neither variable is set; a
  token without a user id, or the reverse, is refused; the bot needs the App id, the key path, the
  slug and the GitHub intake pair, each missing one its own issue and all reported at once; a
  malformed app id, user id or token is refused without echoing it; `appBotLogin` is the lowercased
  slug plus `[bot]`; the dashboard address loses a trailing slash; the default repo splits into
  owner and name; a blank line counts as unset.
- `config-telegram-scope.test.ts`: `loadConfig` has no bot settings, and a half-set or malformed
  bot configuration does not stop it; `github.appBotLogin` is the lowercased slug plus `[bot]`, and
  null when the slug is unset or blank; a malformed slug is still refused.
- `telegram-messages.test.ts`: a long preview body is cut by code point, so an emoji is never split;
  `/status` shows 30 tickets and then `and N more`.
- `github-issues-app.test.ts` and `github-issues-app-label.test.ts`: the App JWT mints a token for
  one repo with `issues: write` and nothing else; `/app` is read with the JWT; the issue is posted
  with the installation token and its number and URL come back; a 403, 404 or 422 is `refused`,
  and a 503, a timeout or a network error is `unknown`; a label write is `done` on a 200 even when
  its body cannot be read; a repo that is not `owner/name` throws before any request.
- `telegram-actions.test.ts`: each button action survives the round trip through its callback data
  and stays within Telegram's 64 bytes; unknown or malformed data decodes to null.
- `telegram-bot-adapter.test.ts`: `getUpdates` long-polls with the offset and only the two update
  types the bot reads, and sends no offset when it has none; every call is capped by the request
  timeout and stopped by the caller's signal, and a stopped signal makes no request; messages go
  as plain text, with an inline keyboard when given and never a `parse_mode`; a button press is
  answered, with text only when there is some; buttons are removed by editing in an empty
  keyboard.
- `telegram-bot-failures.test.ts`: a failed call throws `TelegramRequestError` carrying a code and
  never the URL, the token or what Telegram said; a `fetch` that rejects with the URL in its
  message loses it; a call stopped by its signal rejects with the abort itself.
- `telegram-bot-updates.test.ts`: a private text message becomes a `text` update and a callback
  query a `button` update with its data and message id; a malformed update is dropped without
  failing the batch; the batch keeps its order.
- `telegram-issue-text.test.ts`: the first non-blank line is the title and the rest, trimmed, the
  body; a single line has an empty body; whitespace only is empty; a title over 256 characters and a
  body over the limit are refused.
- `telegram-loops.test.ts`: the update loop moves its offset past the highest update, backs off
  after a failed `getUpdates` and goes on, does not confirm an update it could not store (so
  Telegram sends it again) and stops when its signal aborts; `runEvery` runs its task each
  interval, survives a task that throws, never starts a run while the last is going and wakes at
  once when aborted.
- `telegram-runtime.test.ts`: the runtime refuses to start without the Telegram configuration or
  without `GITHUB_APP_SLUG` (the bot's own loader reports it), builds its context without any request, answers an unreadable key
  path with the worker's fixed message, and accepts the slug GitHub reports in any case but
  refuses another app's, or a failed lookup, with a fixed message that carries nothing GitHub said.

Integration tests (Postgres):

- `telegram-tables-schema.test.ts`: a draft status nobody declared, a draft for a missing repo and
  a second state row are refused; deleting a repo deletes its drafts and clears it as the selected
  repo; the migration's `down` drops the three tables and `up` seeds the state row again.
- `telegram-tables.test.ts`: a repeated `update_id` is not accepted twice; a draft is stored
  `pending` with no issue and no build; of two concurrent claims to `creating` exactly one wins; a
  cancelled draft cannot move to `creating`; the issue number is kept; the build mark is set once
  and can be cleared; retention removes only rows older than 7 days; the state is one row and keeps
  the fields a patch leaves out.
- `telegram-router.test.ts`: a stranger gets no reply and nothing is stored, and neither does a
  group message from the owner; an update redelivered is handled once; a message from the owner
  gets a preview with Create issue and Cancel; with no repo chosen it asks for `/repo` and stores no
  draft; text that cannot be an issue is refused without a draft; other commands and updates get
  the help text; an unknown button, or one for a draft that is gone, says it is no longer
  available; a handler that throws is answered with "Something went wrong" and the next update is
  still handled.
- `telegram-commands.test.ts`: `/repo` stores a connected repo and refuses a disconnected one, and
  says so when none is connected; `/status` lists issue numbers and stages and nothing else, and
  asks for `/repo` when none is chosen; a chosen repo that has since been disconnected falls back
  to the default repo, then to `/repo`.
- `telegram-create-issue.test.ts`: Create issue pressed twice, and twice at once, opens one issue; a
  refused create, or a token that cannot be minted, returns the draft to `pending` and a later
  press can create it; a cancelled draft says it is no longer available and calls GitHub not at
  all; a disconnected repo refuses without minting a token. An unknown outcome leaves the draft in
  `creating` and tells the owner to check GitHub.
- `telegram-create-issue-recovery.test.ts`: buttons that cannot be removed neither undo a created
  issue nor stop a cancel, and are logged by class name; a repeated Create offers Start build until
  the build has started; a repo that is not ready leaves the draft exactly as it was, because
  nothing claimed it.
- `telegram-error-details.test.ts`: a refused GitHub request is logged with its class name, status
  and path without the query; any other error is logged by class name alone.
- `telegram-lock-lost-handler.test.ts`: a lost lock is logged, sets the exit code to 1 and aborts
  the bot's signal.
- `telegram-single-owner-lock.test.ts`: a second bot is refused while the first holds the lock and
  takes it after the release; releasing is not a loss; a terminated connection reports the loss
  and frees the key; an unreachable database throws without reporting a loss.
- `telegram-start-build.test.ts`: Start build pressed twice, and twice at once, adds the label once;
  a refused label, or a token that cannot be minted, clears the mark so the button can be pressed
  again; a disconnected repo refuses without minting; an unknown outcome keeps the mark.
- `telegram-build-watch.test.ts`: a ticket that appears is reported as queued; none within the
  watch suggests `pnpm smee`; a watch that throws is logged by its class name and never reaches the
  update loop; buttons that cannot be removed do not stop the build.
- `telegram-notifications.test.ts`: a failed run sends its stored reason with Try again; with a
  pull request it links it, and a ticket that is no longer failed gets no button; a failed
  simulated run says `SIMULATED:` and has no button; a successful `run_finished` sends nothing;
  opened, updated and reopened pull requests are all "ready for review", and merged, closed
  without merging and the two conflict events have their own sentences; a run with no pull request
  number still gets a message; SIMULATED follows the event while Try again follows the ticket and
  its latest run.
- `telegram-notification-cursor.test.ts`: the first start skips history; a start on an empty event
  table stores 0, not null; a restart replays nothing; nothing is sent before the cursor is
  started; an event inside the settle window waits for the next pass, and `settleMs` replaces the
  window; a failed send still moves the cursor and the next event is still sent; a batch ends at
  the last event it read; events that send nothing still move the cursor past them.
- `telegram-notification-failures.test.ts`: a 429 keeps the cursor and stops the batch, and the
  next run sends both events; so does a send that got no answer, until the event is ten minutes
  old, when it is logged and skipped; any other Telegram refusal is skipped and the cursor moves; an event
  that cannot be built yet throws and keeps the cursor; one that could not be built for ten
  minutes is logged by class name, skipped, and the next event is sent.
- `telegram-notification-content.test.ts`: without a dashboard address no message has a dashboard
  link; no message contains a ticket's title or body.
- `telegram-retry.test.ts`: Try again queues a run whose actor is `telegram`; two presses at once
  queue one; a ticket no longer failed, and one that does not exist, each get their reply; every
  retry refusal has its own reply and none is the generic one; buttons that cannot be removed are
  logged and the run is still queued.
- `ticket-retry-source.test.ts`: a Telegram retry records actor `telegram` and "Run queued again
  from Telegram"; a dashboard retry is unchanged.
- `github-trigger-app-bot.test.ts`: a label from the App's own bot queues a ticket, whatever the
  case of its login; another bot, the slug without `[bot]`, any other label, the daily cap and a
  disconnected repo are each still refused; with no slug set the bot is ignored and an allowlisted
  sender is still accepted.
- `event-reads-after-id.test.ts`: events after an id come back in id order and only of the asked
  types; one newer than the settle window is left for the next read; `findLatestId` is null on an
  empty table.

Existing tests changed with the feature: `config.test.ts`, `github-webhook-plugin.test.ts`,
`github-installation.test.ts`, `github-trigger-log.test.ts`, `run-summary-fields.test.ts`, the
`ticket-retry*` files and `github-run-outcome-during-retry.test.ts`, with their fixtures
(`outcome-during-retry-fixtures.ts`, `ticket-retry-race.ts`). The change is the new input only:
`appBotLogin` in the config shapes they build or compare, and the retry's `source`.

## Concurrency tests

Dedupe and claiming are tested against real Postgres, because a mock cannot prove a constraint
or `SKIP LOCKED`:

- the same issue submitted concurrently gives one ticket, one run and N-1 `duplicate_ignored`
  events; the same number in two repos gives two tickets (`intake.test.ts`);
- 8 concurrent claimers on one queued run: exactly one wins; 20 runs and 5 claimers: every run
  claimed exactly once; a run locked by another transaction is skipped, not waited on; a claim
  counts one claim and one session (`claiming.test.ts`); a run at the session cap is never
  claimed, one with a session left is, and a capped run ahead in the queue does not block the one
  behind it (`claiming-session-cap.test.ts`);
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
  is skipped and swept once released, and after the sweep, whether it requeued the run or failed it,
  the old owner's `renewLease` and `recordPullRequest` return null (`run-lease-sweep.test.ts`);
- a run whose worker died is requeued once, and when it is no longer running by the time the
  requeue reaches it, the requeue leaves it alone (`run-lease-requeue.test.ts`); a run with no
  session left that finished after the sweep read it is not failed over again
  (`run-lease-give-up-guard.test.ts`);
- two retries of one failed ticket at once, whether the same request twice or fired together, queue
  one run, and the second gets a refusal (`ticket-retry.test.ts`);
- a renewal on a run row someone else has locked rejects within about a second and cancels its
  query instead of hanging (`run-renew-timeout.test.ts`);
- a merged pull request delivered twice records one outcome event (`github-outcome.test.ts`);
- the Telegram bot's doubles, each decided by a constraint or a conditional `UPDATE`, never by a
  read: one `update_id` redelivered is handled once (`telegram-router.test.ts`,
  `telegram-tables.test.ts`); two concurrent claims of a draft's `creating` move let exactly one
  win (`telegram-tables.test.ts`); Create issue pressed twice, and twice at once, opens one issue
  (`telegram-create-issue.test.ts`); Start build pressed twice, and twice at once, adds the label
  once (`telegram-start-build.test.ts`); Try again pressed twice at once queues one run
  (`telegram-retry.test.ts`).

## The two-process worker test

`worker-processes.test.ts` starts two real workers with `spawnWorker`
(`test/support/spawn-worker.ts`), which spawns `src/worker/run-worker.ts` with distinct `WORKER_ID` prefixes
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

The repair loop and retry add and extend these files. `try-again-button.test.tsx`: one empty
JSON `POST` to the ticket's retry path; the button is disabled while the request is pending, and
two clicks before it can render disabled send one request; it is usable again once a refusal has
been answered; a queued retry marks every board and only that ticket's timeline stale; the text of
an unexpected server error stays off the screen, an unreachable API is named, and an answer that
breaks the contract counts as a failure and invalidates nothing. `sessions-line.test.tsx`: the
`<n> of 3 sessions` line, and nothing before the first session or for a simulated run.
`timeline-sessions.test.tsx`: "Try again" sits right after the Runs table when the ticket is
retryable and is absent otherwise, queueing reloads the ticket and drops it, the sessions show in
the header, and each session start is a divider that shows only its message and keeps SIMULATED
when the server marked it. `ticket-card.test.tsx` adds the button beside the card link and never
inside it, on a failed retryable ticket only, and the sessions count on a card whose run started
one. `api-client.test.ts`: a read is a `GET` with no body, and `postJson` is a `POST` with a JSON
body, even when the body is undefined. `error-notice-messages.test.tsx`: a refused board or ticket
read shows the reason the server gave, with Retry, and the text of any other server error stays
off the screen. `css-module-classes.test.ts`: every component uses only the classes its own CSS
module defines, since the tests do not process CSS and a missing class would pass unnoticed. In
`packages/contracts`, `workflow.test.ts` covers the event types and `ticket.test.ts` the
`sessionsStarted` and `retryable` fields (`retryable` is a boolean: `null`, `0` and `1` are
refused).

The merge conflict badge adds `merge-conflicts-badge.test.tsx`: the badge shows inside the card
link, in the table row's stage cell and in the ticket page's header only when `hasMergeConflicts`
is true, and on the card it adds no link, so the PR chip stays the one link beside the card's own.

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
mount, a throwaway GitHub repo) covered the old versions of checks 1 and 2 and of the dead-worker
half of check 3 (all three have since been rewritten), and checks 6, 7, 8 and 9 as they stand.
Each run made 3 model calls, none unknown, all on Sonnet, and the factory's cost matched
Claude Code's own `total_cost_usd`. Those runs predate the repair loop: one agent session per run,
a branch named for the run and the old checkout layout.

The repair loop and retry then ran for real, all seven checks in
[Repair loop and retry](#repair-loop-and-retry), against the private test repo with
`claude-sonnet-5-5`: seven runs, 29 model calls, $0.21 in all, every call on Sonnet. That run also
killed a worker mid-agent, so both halves of check 3 happened to one run. Not yet done:

- **Check 4 and check 5.** Two workers with long checks, and Ctrl-C, have not been run.
- **The provider's bill.** The cost is arithmetic against our own price table. Nobody has compared
  it with the figure on the provider's usage page, which is the only check on the table itself.
- **OpenRouter and native Linux.** Neither has been tried.
- **A click on "Try again".** The dashboard was rendered in a browser and looked right, but the
  button was never pressed there: its pending and error states are unseen. The route behind it was
  exercised with `curl`.

Treat everything not listed as done as unverified, and expect to fix something.

### Set up

1. The App, the install, the allowlist and `.env` from the "GitHub intake" section of the
   [README](../../README.md), with `GITHUB_WEBHOOK_SECRET`, `FACTORY_GITHUB_OWNER`,
   `FACTORY_API_TOKEN` and `SMEE_URL` set. Store the checks the worker will run, for example
   `pnpm repo:configure --repo owner/name --checks-file ./checks.json`.
2. `pnpm agent:image` builds `agent-factory-agent:3`. It needs the network. Build it again after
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
   schema fails at its first claim, the usage columns come from `20261214000001_run_usage.ts`,
   without which the usage writes fail, and the session columns come from
   `20261216000001_run_sessions.ts` (a claim writes `claim_count` and `sessions_started`, so a
   worker on the older schema fails there too), with the new event types in
   `20261216000002_event_types.ts`. For two workers, give each a prefix (the worker adds a random suffix):
   `WORKER_ID=headless-a pnpm worker` and `WORKER_ID=headless-b pnpm worker`. Each worker starts its
   own model proxy before it claims anything.

### Docker mounts

The agent's container sees its session checkout (read-write, at `/workspace`) and its control
directory (read-only) through bind mounts of directories under `FACTORY_WORKSPACES_DIR`, both
inside the claim's own `claim-<n>/` directory. A Docker VM that does not share that path with the
host (under Colima, a path outside the VM's `mounts`, or `mounts: null`) gives the container an
empty directory instead of an error, and every agent would then be ended by its watchdog after a
minute.

So the headless worker checks before it claims anything, right after its model proxy starts: it
writes a sentinel file to a fresh `mount-check-<token>/` under `FACTORY_WORKSPACES_DIR`, runs one
throwaway container of `agent-factory-agent:3` (`--rm`, `--pull never`, `--network none`, the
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
then `docker run --rm -v "<workspaces dir>:/w" --entrypoint ls agent-factory-agent:3 /w` must list
it.

On a Colima VM with no host mounts, the check ran against the real image and failed as expected
with `SENTINEL_NOT_VISIBLE` in about 2 s, leaving no container and no sentinel. After a mount
covering `~/.agent-factory/workspaces` was added to the VM, it passed at every worker start.

### The checks

Each run's log is `<FACTORY_WORKSPACES_DIR>/<instance id>/run-<runId>/run.log`, by default under
`~/.agent-factory/workspaces`.

1. **A labelled issue becomes a pull request.** Label a small issue (a one-line change) `factory`
   as the owner. The card goes Queued, In progress, then Review. The timeline shows the claim, a step
   for each file the agent read or edited with its `Read`, `Glob`, `Grep`, `Edit` or `Write` tools
   (an edit made through `Bash` leaves no step, and most of a real session's work is `Bash`), one
   `check_ran` per stored check, `Pull request #<n> opened`
   and `The pull request is ready for review`, none of it SIMULATED. On GitHub there is a branch
   `factory/issue-<n>` and a pull request (not a draft) with the issue's title, a body with each
   check's exit code and `Closes #<n>`, the owner as a requested reviewer, and a commit authored by
   the App's bot. The card has a "PR" chip and the ticket page a "Pull request" link, and the card
   shows `1 of 3 sessions`. The run's `claim-<n>/` directory is gone and `run.log` is there;
   `grep -c sk-ant run.log` prints 0. The card has a usage line, for example `210K tokens · $0.52`: while the agent works it grows and ends with
   `running`, and once the card is in Review the `running` is gone and, normally, there is no `≥`. The ticket
   page lists the run under "Runs" with its state `exact` and the model ids it used. The
   ids are `claude-sonnet-5-5`, with at most a Haiku beside it; an Opus or Fable entry means the pin
   did not hold. Compare the cost with the figure on the provider's usage page for the key: the
   factory's number comes from its own price table, and this is the first time it meets a real
   bill.
2. **A check that never passes ends the run after three sessions.** Store a check that fails, for
   example `exit 1`, and label another issue. A failing check starts a repair session, so each of
   the three sessions ends with a `Check "<name>" failed (exit 1)` event, and the card lands in
   Failed with `Gave up after 3 agent sessions` and `3 of 3 sessions`. The ticket page offers "View
   log", which opens the log as plain text, the workspace path with "Copy path", and "Try again",
   which the board card offers too. The `claim-<n>/session/` directory is still on disk. Nothing was
   pushed (`git ls-remote origin 'factory/*'`). The four real runs predate this behaviour.
3. **A killed worker's run is requeued after the lease, and its container stops itself.** Start a
   run whose agent works for a few minutes. Give it real work, such as a feature with several
   files: an issue that asks for `sleep 60` does not do it, because the agent treats the issue text
   as untrusted and skips the command. While it is In progress, `kill -9` the worker's node
   process (`pgrep -f 'node.*src/worker/run-worker.ts'`) and watch `docker ps`. The agent's
   container is gone within about 70 seconds: the watchdog sees the counter stop, ends the command
   after `WATCHDOG_STALE_SECONDS` (60 s, then 5 s of grace before it is killed), and the container is
   removed. The card stays In progress. Start a worker again, or leave a second one running. About
   `RUN_LEASE_MS` (2 minutes) after the last heartbeat, the next sweep (at the new worker's start,
   then every minute) requeues it with `The worker stopped; the run was queued again`: the card
   goes back to Queued, and a worker claims the run again and starts a `restart` session, counted as
   `2 of 3 sessions`. Its usage line starts with `≥` and its row under "Runs" reads `at least`,
   because the first session's final usage was never written. A container the watchdog did not stop
   shows in `docker ps -a --filter label=agent-factory.managed=1`. The cleanup runs when a worker
   starts and right after a sweep that requeued or failed a run, so one that is still listed after
   the sweep took this run is a bug. A run whose worker dies in all three sessions is failed by the
   third sweep with `Gave up after 3 agent sessions`. A worker killed later, between the push and the
   pull request, leaves the branch `factory/issue-<n>` on GitHub with no pull request and the usage
   already final (no `≥`); the requeued run publishes onto that branch (a merge commit, unless the
   earlier push already holds the tested tree) and opens the pull request.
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

### Repair loop and retry

All seven ran against the real image, GitHub and `claude-sonnet-5-5`, on the private test repo, with
two workers (`accept-a`, `accept-b`): seven runs, 29 model calls, $0.21 in all, every call on
Sonnet, no container left behind. Each says what to do and what was seen.

**Before the first run.** Colima needs a host mount that covers `FACTORY_WORKSPACES_DIR`, or the
worker stops at start with `SENTINEL_NOT_VISIBLE` ([Docker mounts](#docker-mounts)). The first
attempt hit exactly that, because the VM had no mount; with one added, the agent container, at
uid 1000, wrote into the `claim-<n>/session/` directory the worker recreates (mode 0700) for every
session. Start the worker with only one model key set: both a `FACTORY_ANTHROPIC_API_KEY` and a
`FACTORY_OPENROUTER_API_KEY` in the environment stop it.

1. **A clear issue is one session. Passed.** Label a small, clear issue. One session, the checks
   pass, and the pull request is ready for review on `factory/issue-<n>`. Seen: 1 session, 1 claim,
   about 17 s end to end, 3 calls, $0.0569 (the same as `run.log`'s `total_cost_usd`). The pull
   request was not a draft, changed only the two source files, had a commit by the App's bot and
   the owner as reviewer, and its body held the check's exit code and `Closes #<n>`. `claim-1/` was
   removed, `run.log` kept, and it held no `sk-ant`.
2. **A failed check is repaired. Passed.** Use an issue whose first session fails a check. A repair
   session follows with the check's output in its prompt, and the same run publishes. Seen: a
   stored check that wanted a `CHANGELOG.md` mentioning the new function failed in session 1 (exit
   1, the issue never mentioned it). Session 2, "repair after a failed check", wrote the file, and
   the agent called it "what the 'changelog' check asked for", which shows the output reached the
   prompt. One claim, 2 sessions, 6 calls, $0.0414, and the pull request body lists both checks at
   exit 0.
3. **An impossible issue gives up. Passed.** Label an issue no change can satisfy. Three sessions
   run, the run fails with `Gave up after 3 agent sessions`, and nothing is pushed. Seen with a
   stored check that always fails: 3 sessions (2 repairs), the ticket Failed, no pull request, no
   branch on GitHub and `pushed_commits` empty. 8 calls, $0.0498. The failed run keeps its
   `claim-1/` checkout until the ticket's next run.
4. **A killed worker's run is requeued. Passed.** `kill -9` the worker mid-agent, as in check 3 of
   [The checks](#the-checks). The sweep requeues the run, a worker restarts it, and the new session
   is counted. Seen: the agent container, orphaned by the kill, ended itself 57 to 68 s later. The
   lease sweep on the second worker, about 2 minutes after the kill, wrote `Agent session 1 ended:
The worker stopped before the run finished` and `run_requeued`, and that worker claimed the run
   (2 claims, 2 sessions). Session 2 ("restart after the worker stopped") passed and opened the pull
   request. The killed session made no model call, so the card showed `at least` for usage.
5. **Try again reuses the branch and the pull request. Passed.** Close the pull request: the ticket
   is Failed. Press "Try again" on the board. The same branch gets a merge commit, the pull request
   is reopened, the history is kept and nothing is force-pushed. Seen with `POST
/api/tickets/<id>/retry` and the API token (202 with a new run id): the pull request was
   reopened, not a second one, and the new tip is a merge commit whose parents are the old tip and
   master. GitHub's compare of old tip to new tip says ahead by 1, behind by 0, so no force push.
   The retry had a fresh 3-session budget.
6. **Foreign commits are refused. Passed.** Push a commit to the branch by hand, then retry. The
   run fails with `The branch has commits the factory didn't make`. Seen: after the hand-pushed
   commit, the retry ran a full session and its check passed, then halted at publish. The run
   failed, `pushed_commits` stayed empty, the branch tip was still the hand-pushed commit and the
   closed pull request stayed closed. The halt comes after the session, so a retry against a
   foreign branch costs one session ($0.0104 here).
7. **A relabel is a retry. Passed.** Label a Failed ticket again. It behaves as "Try again" does in
   check 5. Seen: removing the label alone left the ticket Failed; adding it back queued a run with
   `Run queued again after a failure` and a fresh budget, and a pull request opened on the issue's
   branch. The route's own event reads `Run queued again from the dashboard`.

The route also refused what it should, live: a ticket in review gave 409 `Only a failed ticket can
be retried`, a simulated Done ticket the same 409, no credentials 401, an unknown ticket 404.

**Found while running them.** The first is fixed; the rest are not.

- **A retry deleted the earlier runs' logs. Fixed.** When a ticket's next run started, the worker
  removed each earlier `run-<id>/` directory whole, `run.log` included. Three of the runs above lost
  their logs this way, yet the API still reported `hasLog` for them and `GET /api/runs/<id>/log`
  answered 404. The worker now removes only the earlier runs' checkouts, through the same `remove`
  that ends a run, and the retention sweep is the only thing that deletes a log. This was not
  re-run against the real stack.
- **The card's `workspacePath` can name a directory that is gone.** After a successful run it still
  names `claim-<n>/session`, which the cleanup removed.
- **A failed retry loses the card's PR chip**, because the pull request number is on an earlier run.
- **Some events sit under the wrong session divider.** `Run queued again…` and `Claimed by…` render
  under the previous session's divider on the timeline.

### Request changes round

Not run for real yet. It spends up to one run cap. Run `pnpm agent:image` first (the image is
`agent-factory-agent:3`; an older one gives the agent no prompt), `pnpm db:migrate`, and subscribe
the GitHub App to **Pull request review**. With the API, `pnpm smee` and a headless worker running,
take a small ticket that is in Review:

1. **The round starts.** Comment on a line and submit **Request changes** as an allowed sender. The
   ticket goes to Queued with "Changes requested on pull request #N".
2. **It builds on the code.** The same pull request gains one commit whose diff holds only what you
   asked for, and the ticket returns to Review.
3. **Your commit is kept.** Push a commit to the branch, then request changes. The new commit sits
   on top of yours.
4. **A moved branch is refused.** With the worker stopped, request changes, push another commit and
   start the worker. The run fails "The branch changed after the review. Request changes again."
   with no agent session.

### Resolve conflicts

Not run for real yet. Run `pnpm db:migrate`, then with the API and a headless worker on
`claude-sonnet-5-5` and the repo's run cap at $2, take a ticket in Review that shows **Merge
conflicts** (a text conflict) and `POST /api/tickets/<id>/resolve-conflicts` with the API token.
Expect: the ticket goes to Queued with "Conflict resolution requested from the dashboard"; the
same pull request gains one merge commit that keeps both sides and no marker; GitHub no longer
reports a conflict; the ticket returns to Review and the badge clears within about a minute. A
second request while the run is queued answers 409 "A run is already active".

### Merge conflict badge

Run against the real stack on 2026-12-17: a headless worker on `claude-sonnet-5-5`, GitHub itself
and the private test repo, with the dashboard opened in a browser. All three steps passed. The
automated tests fake GitHub's answer, so this is the only check of GitHub's own `mergeable` value.
Apply the migration first (`pnpm db:migrate`); the worker claims any queued run, so clear the queue
unless you want it run. To repeat it you need an open pull request in Review that conflicts with
`master`:

1. **The badge appears.** Within about a minute of the worker starting (it checks at start, then
   every 60 s) the ticket's card in Review shows **Merge conflicts** and the status line "The
   pull request has merge conflicts". The ticket page shows the badge and one
   `pull_request_conflicted` event. Leave the worker running a few more minutes: no second event.
2. **The badge clears.** Merge `master` into the pull request's branch by hand and push. Within
   about a minute the badge is gone and the timeline gains one "The pull request no longer has
   merge conflicts".
3. **A stopped worker changes nothing.** Stop the worker and make the pull request conflict again:
   the badge stays as it was until a headless worker runs again.

What the real run showed:

- **Step 1.** The first check flagged the pull request GitHub had already computed. A second one
  that conflicted too answered `mergeable: null`, was left alone, and was flagged on the next tick,
  60 s later. Each ticket got exactly one event, however many ticks followed. Clean pull requests
  stayed unflagged, and a pull request that was already merged (its ticket still in Review, because
  no webhook was forwarded) was left alone.
- **Step 2.** After a hand-made merge commit was pushed, GitHub reported the pull request as
  `UNKNOWN` for a few seconds, then `MERGEABLE`. The flag cleared on a following tick, with one
  cleared event and the status line "The pull request no longer has merge conflicts".
- **Step 3.** With the worker stopped, GitHub reported `CONFLICTING` for more than two minutes and
  the card still read "no longer has merge conflicts". The restarted worker flagged the ticket
  again, with a second `pull_request_conflicted` event, and flagged three other pull requests that
  the same change on `master` had put in conflict. Each matched GitHub's own answer.
- **The dashboard.** Seen in headless Chrome: the badge sits beside the repo chip on a board card,
  in the stage cell of the table (where it wraps onto its own line under the stage pill) and
  beside the stage pill on the ticket page.
- **Cost.** The worker spent nothing on the check itself; the only spend was four queued retries it
  claimed at start ($0.12).
- **A hand-made commit makes the branch foreign.** Merging `master` into a factory branch by hand
  means a later "Try again" on that ticket refuses the branch ("The branch has commits the factory
  didn't make"). Use a branch you do not mean to retry.

### What only the real thing can show

Look for these during the checks above. None is covered by a test. Each says what the first real
runs showed.

- **The real `claude -p` run.** Worked: the agent started, steps appeared on the timeline, and the
  `stream-json` parsing gave the same cost as Claude Code's own result. Not seen yet: a run that
  edits nothing (`The agent changed nothing`) and a stalled or turn-limited run (`The agent hit its
time or turn limit`); each now ends its session and starts a retry.
- **The patch export.** Worked: the script in the real image produced patches that opened two
  pull requests. A failure here reads `Publishing to GitHub failed` and the cause is in `run.log`.
  The first pull request also carried a `pnpm-lock.yaml` nobody asked for; the second changed only
  the two files the agent edited. The cause of the stray file has not been found, so look at the
  file list of each pull request.
- **Who owns the mount.** Worked on Colima with a host mount: the agent at uid and gid 1000:1000
  wrote into `<run>/claim-<n>/session`, which the worker recreates (mode 0700) for every session,
  in all seven repair-loop runs. A native Linux host, where the worker's uid is not 1000, is
  untried.
- **The control mount and the watchdog.** The worker writes a counter to
  `<run>/claim-<n>/control/alive` every 5 s and the container sees it read-only at `/run/factory`. The live runs lasted 12 s to
  about 80 s from queue to last event, and the watchdog never fired in a run that ended on its own.
  Longer runs have not been watched, so the counter's lag and the rare empty read (a file just
  renamed over can show as missing for a moment) are still unmeasured. With the counter fed for 15 s
  and then stopped, an isolated container of the real image ended 61 s later and removed itself. A
  real `kill -9` of the worker did the same to its agent container, 57 to 68 s later (repair check
  4). A mount the VM does not
  share at all stops the worker at start ([Docker mounts](#docker-mounts)); a mount that is shared
  but slow or flaky would still show as agents ending after about 60 s with `The agent stopped with
an error`. Only the agent container has a watchdog. A check or export container of a killed
  worker is left to a later worker's janitor, which has not been tried against one.
- **Reaching the proxy.** The gate reaches the worker's proxy at `host.docker.internal`,
  added to the run's gate with `--add-host ...:host-gateway`, while the proxy listens on `127.0.0.1`. That worked on
  Colima, because its dockerd points `host-gateway` at the host. On native Linux `host-gateway` is
  the Docker bridge's address (usually `172.17.0.1`), which a proxy on `127.0.0.1` does not serve:
  there `FACTORY_MODEL_PROXY_BIND_HOST` must be an address the bridge reaches, such as the
  bridge's own address (it takes any one interface, never a wildcard). That setup has not been
  tried.
- **The model pin.** `FACTORY_AGENT_MODEL` sets `ANTHROPIC_MODEL`, which Claude Code may not apply
  to every call: it can send some to Haiku. In the four earlier runs and the seven repair-loop runs
  (29 calls) the "Models" column showed only `claude-sonnet-5-5`, so the pin held there. The proxy
  counts and prices whatever arrives. A path
  outside `POST /v1/messages` and `/v1/messages/count_tokens` answers 403: the worker log's four
  `model proxy refused a request` lines were all the requests made by hand in check 9, so no real
  session was refused.
- **The usage line in a browser.** Rendered in headless Chrome after the repair-loop runs: the
  board showed `N of 3 sessions`, the ticket-wide usage with `≥` where it was incomplete, and a
  "Try again" button under each failed card. The ticket page showed the runs table (`at least` for
  the killed run) and the session dividers on the timeline, and at 500 px (the narrowest that
  Chrome's headless mode allows) the table scrolled inside its box. Not seen: a card that is
  `live`, `at least` and `cost unknown` at once, or a press of "Try again" and its pending and error
  states.
- **Pinned versions.** The Dockerfile pins Claude Code, corepack and pnpm, but the base image is
  `node:26-slim` by major version with no digest, so a rebuilt image can differ.
- **A git timeout reads `git <subcommand> failed: SIGKILL`**, and killing git does not kill what it
  started.

## Tracing (manual acceptance)

The tracing tests stand in for Langfuse with a local server that records what it is sent. This
list is what that cannot prove, so run it against a real Langfuse and the private test repo
before trusting a trace. **It was run once, on 2026-12-18**, against Langfuse v3.227.1 on an 8 GiB
Colima VM (see [Colima memory](../../README.md#colima-memory) in the README: the 2 GiB VM the
profile was written on never reached a healthy Langfuse). The results are under each step. The
compose now pins v4.101.0; what was checked after that move is under
[Moving to v4](#moving-to-v4).

On v4 in its default write mode (`events_only`) Langfuse's v1 read API for traces answers 404.
Read a trace with the Observations API v2 and the project's keys as Basic auth:
`GET /api/public/v2/observations?traceId=<id>&fields=core,basic,time,model,usage,metadata,metrics&limit=100`
(cursor pagination). Steps 2 and 5 below were read with `GET /api/public/traces/<id>` on v3.

The healthchecks held on the 8 GiB VM: all six services were healthy 16 s after the first
`pnpm tracing:up`, and `--wait` succeeded again after a Colima restart and after `pnpm
tracing:down`, so the `langfuse-web` probe with `$$HOSTNAME` (see `compose.yaml`) is confirmed. If `pnpm tracing:up` ever times out, suspect the
probes first. Memory then was about 1.15 GiB for `langfuse-web`, 0.8 GiB for ClickHouse and
0.5 GiB for `langfuse-worker`.

Use `claude-sonnet-5-5` only, as in the headless acceptance above, and the same private test
repo. Set up as in [Set up](#set-up) for the headless worker, then
[Create a project and keys](../../README.md#create-a-project-and-keys) in the README.

**If any step or item below fails, stop and bring it back.** Do not patch the exporter or the
compose file to make it pass: a trace that looks right only after a workaround is the thing this
acceptance exists to catch.

### Procedure

The seven steps ran against `eazygood/af-acceptance-sandbox`, with `claude-sonnet-5-5`, one worker
at a time (`headless-a` to `headless-d`), a Postgres database cloned from the dev one, and the
sandbox repo's stored check `pnpm test`. A run took about a minute or less. What was seen is under
each step.

1. **Start Langfuse.** `pnpm tracing:up`, open `http://localhost:3100`, create a project and a key
   pair, put the four `LANGFUSE_*` variables in `.env`, restart `pnpm dev` and the worker.
   **Passed.** Healthy in 16 s (above), the keys worked, and the worker started. One setup
   problem, not a tracing one: this machine's Colima profile had no host mounts at all
   (`mounts: null`, no virtiofs in the VM), so the worker stopped at its mount check with
   `SENTINEL_NOT_VISIBLE`. `colima start --mount ~/.agent-factory/workspaces:w` fixed it.
2. **A clear issue to a pull request.** Open the trace from the ticket page ("Open trace" beside
   "View log"): the session, its model calls (as generations) and the checks are there, and the
   claim span carries the pull request's number and URL. **Passed**, read through
   `GET /api/public/traces/<id>`, and the link as the dashboard renders it (headless Chrome). Issue
   #18, 1 claim, 1 session, pull request #19, $0.059038. The trace had 7 observations: `claim`
   (`pullRequestNumber` 19, `pullRequestUrl`, `usageState` exact) over `session` (kind `first`)
   with 3 `model call` generations (model `claude-sonnet-5-5`) and the `test` check, then `publish`.
   `input` and `output` were null on every one. Not done: opening the trace in Langfuse's own UI
   signed in (see item 1 below).
3. **The cost matches, and a killed worker is marked.** For that run, the cost in Langfuse (the
   calls' costs summed, and the totals in the metadata) equals the dashboard's cost. Then `kill -9`
   a worker while its agent is running: the requeued run's trace may be partial for the first
   claim, carries the cost incomplete marker (`costIncomplete`), and the dashboard shows "at
   least". **Passed.** For run 20018 the three calls' costs were $0.049149, $0.0055522 and
   $0.0043364, summing to Langfuse's `totalCost` of $0.0590376, the dashboard's $0.059038 and the
   trace's `cost`. Two kills. The first came about 17 s into the run, after the agent session had
   ended and the final usage was written: the requeued run was exact (`costIncomplete` false), and
   the first claim's session and calls were in the trace, parented to a claim span that was never
   sent. **Kill within a few seconds of the agent starting**, as the second did, 3 s in with one
   call metered: the requeue set the usage to incomplete, the trace had `costIncomplete` true, the
   claim 2 span `usageState` `at_least`, one orphan `model call` from the lost session, and the
   API's `usage.state` and the dashboard said "at least". The run's $0.028002 was the sum of
   that call and the three of the second session.
4. **A check that fails once.** The trace shows the repair session, of kind `repair`, after the
   session that ended with the failed check. **Passed.** A stored second check, `grep -q isPositive CHANGELOG.md`, failed in
   session 1 (exit 2, the file did not exist). The trace had session 1
   (`kind: first`, `failure: Check "changelog" failed (exit 2)`, 3 calls, `test` passed,
   `changelog` failed), then session 2 (`kind: repair`, 4 calls, both checks passed), then
   `publish`. 15 observations, $0.049078, pull request #25.
5. **Nothing the issue wrote.** Put a fake secret in the issue's body, then search the trace's
   exported data for the issue's title, its body and that secret, for example by fetching
   the trace's observations (see the read recipe above) with the project's keys as Basic auth and
   looking in the web page too: none of them appears anywhere. **Passed for the API data.** Issue #18 had
   `AF12-CANARY-SECRET-5c1e8a` in its body. The whole trace JSON had no match for the canary, the
   title, `isEven`, `Reviewer note`, `staging token`, `even integer`, `src/math`, `Authorization`,
   `sk-ant`, `pk-lf` or `sk-lf`. Not done: the Langfuse web page, which renders this same data.
6. **Langfuse stopped mid-run.** `pnpm tracing:down` while a run is in its agent session: the run
   finishes as it would have, and the worker's log has the fixed `trace export failed` line, with a
   span count and nothing Langfuse said. Start Langfuse again afterwards. **Passed.** Stopped at
   the run's claim. The run finished and published (pull request #27, 4 calls). The log had three
   lines, `trace export failed { spans: 1 }`, then `{ spans: 2 }` twice, and nothing else. The
   worker kept running. After `pnpm tracing:up` the trace held only the 3 model calls exported
   before the stop, and the other 5 spans were lost.
7. **Langfuse variables unset.** Remove them from `.env` and restart: no "Open trace" link on the
   dashboard, a new run is claimed and finishes, and runs claimed before still show no link.
   **Passed.** The four earlier tickets' `traceUrl` was null, a new run (issue #28) was claimed and
   published (pull request #29) with a null `trace_id`, and the worker's log had no tracing line.
   With the variables back, the killed run's ticket rendered "Open trace" and "at least".

### What only a real Langfuse can show

None of these is covered by a test. Each was an assumption taken from Langfuse's documentation;
what the acceptance showed is under each. Two stay open, and they are the ones that need a person.

1. **The trace link.** `<base>/project/<project id>/traces/<trace id>` opens the trace. The API
   builds this URL itself; no test can know whether Langfuse routes it. **Partly seen.** The
   route exists: that URL answers 200 and a made-up route under the same project answers 404.
   The dashboard renders it as "Open trace". **Seen on v4.101.0:** a URL in that form, for the
   synthetic failing trace (run 99002), opened its trace page signed in. Not yet opened from a
   ticket's own link.
2. **The claim at the root.** The claim span has a remote parent that does not exist (a made-up
   span id, so every claim of a run joins one trace). Langfuse must show it at the root of the
   trace, with the sessions under it, and not drop it or hide its children. **Partly seen.** The
   API keeps the claim and everything under it, and returns the claim with the missing parent's id
   (`0123456789abcdef`), so nothing is dropped. **Seen on v4.101.0**, with the claim sending
   `langfuse.internal.is_app_root` (see [Moving to v4](#moving-to-v4)): the trace page's tree draws
   the claim at the top, both sessions under it and the checks under the first session, each failed
   span badged "Error" with its cause shown as the error. **Not seen:** the killed runs' case,
   spans whose claim span was never sent, which Langfuse also returns, with a parent id that no
   observation has.
3. **No invented cost.** A call whose price the factory does not know is sent with no model name
   and no cost. Langfuse must show it with no cost, and not infer one from the tokens. **Not
   seen.** Every call in these runs was priced (`unknownCalls` 0), and only `claude-sonnet-5-5` may
   be used here. It needs a call to a model the factory does not price.
4. **Numbers and booleans in metadata.** The cost totals (`cost`) and `costIncomplete` are
   sent as a number and a boolean. Langfuse's documentation types metadata values as strings, so
   check that they are kept and shown, and not dropped or turned into something else. **Seen.**
   Both are returned as a number and a boolean, on the trace (`cost`, `costIncomplete`
   true and false) and on the session span (`modelCalls`, `cost`, `costIncomplete`).
5. **Basic auth on the OTLP endpoint.** The endpoint accepts the public key and the secret key as
   Basic auth. The test server only checks that the header is sent. **Seen.** Traces from every
   run arrived with Basic auth, and the same keys read them back from the public API.
6. **The ingestion header.** The exporter sends `x-langfuse-ingestion-version: 4`, which only
   Langfuse v4 needs to show a directly sent span at once. **Seen on v3.227.1 and on v4.101.0:**
   spans were accepted and readable within seconds on both. Whether v4 needs the header was not
   tried: every send had it. Langfuse's upgrade guide says that in `events_only` all OpenTelemetry
   spans are written directly, so it should be harmless there.

Also seen, and not on this list: Langfuse copies each span's OpenTelemetry attributes, resource
attributes and scope into that observation's metadata, so `langfuse.session.id`, `service.name`
and `agent-factory-worker` appear there. They are fixed labels, and the issue's text is not in them.

### Moving to v4

The compose was moved from v3.227.1 to v4.101.0 (2026-12-18), in place, on the volumes the
acceptance above left, with Langfuse's default `events_only` write mode. v4's schema migrations
cannot be undone, so the four data volumes were dumped first. What was seen:

- All six services were healthy about 16 s after `pnpm tracing:up`. `GET /api/public/health`
  answered `{"status":"OK","version":"4.101.0"}`, and ClickHouse was at schema version 62, not
  dirty. Langfuse's background migrations copied the old traces into the new tables.
- The old traces survived with their costs. Run 20018's trace had the same three generations, model
  `claude-sonnet-5-5` and total cost $0.0590376, and one more observation than before: v4 adds a
  virtual root span, `run`, for a trace that came from v3.
- A trace sent by the real exporter (`createLangfuseTracing`, with made-up run facts: two model
  calls costing 0.01 and 0.002, a check and a publish) was accepted with no `trace export failed`
  line and was readable through the Observations API v2 about 12 s later: 6 observations, the two
  calls as generations under the session, with their costs.
- **A finding.** The claim span has a made-up remote parent, and the API reports it with
  `isRootObservation: false`. In v4.101.0 that flag is set only by the span attribute
  `langfuse.internal.is_app_root` (sent as `true`, it makes the flag true; `langfuse.internal.as_root`
  did nothing; tried on three probe spans, one with neither, one with each). v4's trace list
  opens with the filter `Is Root Observation = true`, so a new run's trace may be missing from the
  default list. **Fixed:** the claim now sends `langfuse.internal.is_app_root: true`.
- **Levels, checked after that fix.** A failing trace sent by the real exporter (session 1 with a
  passing and a failing check, ending with a failure; session 2 left open; the claim ending
  `lease_lost`) read back as: the failing check `ERROR` / `check_failed`, the passing one `DEFAULT`
  with no status, session 1 `ERROR` / `session_failed`, session 2 `ERROR` / `lease_lost`, and the
  claim `ERROR` / `lease_lost` with `isRootObservation: true`. **Not seen:** the trace list and its
  level filter in the web page, which need a signed-in browser.

Not done on v4: a real headless run (only the synthetic trace above), and the trace page and the
dashboard's link as Langfuse's web page draws them.

## Budgets (manual acceptance)

The budget tests stand in for Claude Code, Docker and the provider (see
[Budget tests](#budget-tests)). This list is what they cannot prove, so run it with the owner against
the private test repo before trusting the limits. **Result: run on 2026-12-18, from a shell
rather than at a browser ([first run](#result-of-the-first-run)), and again on 2026-12-20 on the
schema with currencies, with the board seen in a headless Chrome
([second run](#result-of-the-second-run)).** The expectations below are what the code and its tests say should happen, and that section says where
the real run differed.

Use `claude-sonnet-5-5` only, as in the headless acceptance above, and the same private test repo
and key (a dedicated one with its own spend limit: the run cap and the monthly budget are estimates
from the factory's own price table, see
[Known limits of the budgets](architecture.md#known-limits-of-the-budgets)). Set up as in
[Set up](#set-up), with `FACTORY_AGENT_MODEL=claude-sonnet-5-5`. `pnpm db:migrate` matters: the budget
columns come from `20261218000001_budgets.ts`, and a worker on the older schema fails at its first
reserve.

**If any step or item below fails, stop and bring it back.** Do not loosen a limit or patch the proxy
to make it pass: a stop that only works after a workaround is the thing this acceptance exists to
catch.

### Procedure

1. **The strip.** Open the dashboard with the API running and the worker stopped. Above the
   columns, the budget strip lists the test repo with its month, for example `$0.00 of $25.00`,
   whatever the repository filter says. A repo that never reserved reads as unspent.
   **Expected:** one row per repo, a bar, and no "used up" note.
2. **Set a run cap.** `pnpm repo:configure --repo <owner/name> --run-cap 0.25` prints `Run cap: $0.25`
   and `Monthly budget: $25.00 (default)`. Then `--run-cap 0.20` and `--run-cap 101`: the API
   refuses both (the CLI checks only that the figure is a number), and the stored cap stays $0.25.
3. **Start a run that costs more than the cap.** `AGENT=claude-headless WORKER_ID=headless-a pnpm
worker`, then label `factory` an issue that cannot be done in a handful of calls (several files
   and their tests). The earlier acceptance runs on this repo were small changes at a few cents
   each, and such a run finishes under the cap and publishes: that shows the meter and nothing
   else, so use a bigger issue. The cap cannot go below $0.25, so a run cannot be made to hit it by lowering it. **Expected
   while it runs:** the card shows `$<cost> of $0.25 this run` with a bar that fills, goes to the
   "near" colour at 80 percent ($0.20), and to "used" at $0.25. The ticket page's header shows the
   same meter. The strip's spend does not move yet: it counts settled sessions, not the one in
   progress.
4. **The stop.** **Expected:** the first session's whole allowance is the cap ($0.25, the minimum
   reservation), so once its cost reaches $0.25 the proxy refuses the agent's next call. Claude
   Code stops instead of retrying or hanging. The timeline shows `Agent session 1 ended: The session
reached its share of the run's spending limit`, then the run fails with `Too little of the run's
$0.25 spending limit is left for another session` when the next session's reserve is refused, before that session's agent
   starts. The ticket moves to Failed, no pull request is opened, and "Try again" appears. No
   message carries the agent's own error text.
5. **Nothing is left reserved, and the figures agree.** Read the rows:
   `docker compose exec postgres psql -U agent_factory -c 'select id, run_cap,
budget_charged, budget_reserved, budget_reserved_month, budget_limited_by, cost from
runs order by id desc limit 1'` and `... -c 'select budget_month, budget_spent,
budget_reserved from repos'`. **Expected:** `run_cap` 0.25; the run's reservation
   columns null; `budget_charged` equal to `cost` while no call was unknown (an overshoot
   is charged in full, so it is at least $0.25); the repo's `budget_reserved` 0 and its `budget_spent` raised by that
   charge; after one poll interval the strip shows the new spend. Note how far the charge went
   past $0.25 (the call in flight when the allowance ran out is paid for), and compare the cost
   with the provider's usage page for the key.
6. **A retry starts again.** `pnpm repo:configure --repo <owner/name> --run-cap default` prints
   `Run cap: $2.00 (default)`. Press "Try again" on the failed card. **Expected:** the new run
   snapshots $2.00 at its first reserve and its meter starts at $0.00 of $2.00 (it does not carry
   the failed run's spend), then it goes on to a pull request or stops by one of the same
   messages. The earlier acceptance never pressed "Try again" in a browser (see above), so this is
   the chance to.
7. **A used-up month.** Read the strip's spend `S` for the repo, then set the budget to leave under
   $0.25: `pnpm repo:configure --repo <owner/name> --monthly-budget <S + 0.10>`. **Expected:** after
   one poll interval the row reads `$S of $<S + 0.10> · used up`, its bar in the danger colour (the
   fill is still the spent share, so it is not full). Label a new issue (or press "Try again" on a
   failed card): the run is claimed and its repo cloned, then fails with
   `The repository's monthly budget is used up`, and no agent container starts (`docker ps` shows no
   `agent-factory-agent` container for it). Then `--monthly-budget default`: the "used up" note
   goes after a poll, and a new run is reserved and starts as usual. This step costs nothing for
   the model.
8. **Put it back.** `--run-cap default` and `--monthly-budget default` leave the repo as it was.

If the first session finished under the cap in step 3, say so in the result and repeat with a larger
issue; do not record the stop as seen.

### Result of the first run

Run on 2026-12-18 against the private test repo with `claude-sonnet-5-5` and the Anthropic key. The
database was a copy of the dev one (`CREATE DATABASE … TEMPLATE`, then `pnpm db:migrate`), so the
shared dev database and the other branches' schema were not touched. The worker's
`FACTORY_WORKSPACES_DIR` sat inside Colima's mount, and webhooks came through smee. About $1.02 of
real spend in all. Every step ran; the differences from the procedure are marked.

| Step | What was seen                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Before any run, both repos read `$0.00 of $25.00`, not used up (the API's figures; the board was not looked at before the first run).                                                                                                                                                                                                                                                                                                     |
| 2    | `--run-cap 0.25` printed `Run cap: $0.25` and `Monthly budget: $25.00 (default)`. `--run-cap 0.20` and `--run-cap 101` exited 1, and the stored cap stayed $0.25.                                                                                                                                                                                                                                                                         |
| 3    | Issue #30 (nine small functions) finished under the cap: run 20018, one session, $0.135596, pull request opened, charge equal to cost, reservation cleared. That is the "finished under the cap" case, so it is not the stop. Issue #32 (five modules) was the bigger one.                                                                                                                                                                |
| 4    | Run 20019 (issue #32), cap $0.25 reserved while it ran. Timeline: `Agent session 1`, `Agent session 1 ended: The session reached its share of the run's spending limit`, `Agent session 2 · retry after an agent failure`, then `The run reached its $0.25 spending limit`. Failed, no pull request, no agent error text. Claude Code did not retry or hang on the 403.                                                                   |
| 5    | `budget_charged` equal to `cost`, $0.2714: **$0.0214 past the $0.25 allowance**. Reservation columns null, the repo's reserved figure 0, its spent figure up by exactly that charge.                                                                                                                                                                                                                                                      |
| 6    | **Differed:** the cap was set to $0.50, not the default $2, to bound the spend, and "Try again" was `POST /api/tickets/:id/retry` (202), not a click. Run 20020 snapshotted $0.50 and its meter started at $0.00. It stopped at $0.298086 with `The run reached its $0.50 spending limit`.                                                                                                                                                |
| 7    | `--monthly-budget 0.81` over a spend of $0.705082: the strip read `usedUp` within one poll. Run 20021 was claimed and failed with `The repository's monthly budget is used up`, charged $0, reservation null, and no `agent-factory-agent` container at any sample. `--monthly-budget default` cleared it, and run 20022 reserved $0.25, started an agent container, and stopped at its share at $0.309407, with its reservation cleared. |
| 8    | `--run-cap default --monthly-budget default` printed `$2.00 (default)` and `$25.00 (default)`; the row holds both as default.                                                                                                                                                                                                                                                                                                             |

What differed from the expectations, and what is still open:

- **Session 2 appears on the timeline though it never starts.** Step 4 expected the run to fail at
  the next reserve with no session-2 event. The timeline shows `Agent session 2 · retry after an
agent failure` first, and the used-up run 20021 shows `Agent session 1` though its first reserve
  was refused and no container started. `session-loop.ts` recorded the start before
  `agent-phase.ts` reserved. Cosmetic, but the timeline claimed a session that did not run.
  **Fixed since:** the start is recorded after the reserve succeeds, so a refused reserve leaves
  no start event.
- **A run stops with money left.** Run 20020 stopped with $0.20 of its $0.50 unspent: a session
  needs at least $0.25, so the next reserve was refused. The message says the run reached its
  limit, which reads oddly beside `$0.30 of $0.50` on the card. **Fixed since:** a reserve the cap
  refuses with part of it unspent says `Too little of the run's $0.50 spending limit is left for
another session`; rows 4 and 6 above show the wording of the day.
- **The overshoot was 9 to 24 percent of a session's allowance.** $0.0214 (run 20019), and
  $0.048 and $0.059 in runs 20020 and 20022 (those $0.25 allowances come from the share formula,
  not from a stored figure). Three samples, not a bound. **Since:** each call's `max_tokens` is
  clamped to what the allowance left can pay for, which has not been measured on a real run.
- **Claude Code on a 403** is answered: the three sessions that hit their allowance ended with the
  fixed message and their runs reached a terminal state. Nothing hung, and no agent container was
  left at the next sample.
- **The cost against the bill is still not compared** with the provider's usage page.
- **The board in a browser** was seen once, in a headless Chrome screenshot taken after the reset:
  the strip rows with their bars (`$1.01 of $25.00`, `$0.00 of $25.00`), the failed card's `$0.31
of $0.50 this run` meter and its fixed reason, and the "Try again" button. Not seen: the "near" and
  "used" colours of a live meter, the ticket page's meter, and the used-up note (the screenshot came
  after the reset).
- **The repair loop still has not run for real.** Session 2 never started an agent in any run, so
  "Try again" has run only through its API, never as a click.
- **Not run:** the two cases in item 5 below.

### Result of the second run

Run on 2026-12-20 against the private test repo with `claude-sonnet-5-5` and the Anthropic key, on
the schema as it is now: `currency` beside every amount, and the columns named `run_cap`,
`budget_charged`, `budget_reserved`, `budget_reserved_month`, `budget_limited_by` and `cost`. The
database was a fresh copy of the dev one, which had never run the budgets migration, so
`pnpm db:migrate` applied both new ones. One worker (`headless-a`), webhooks through smee, the board
in a headless Chrome (Playwright was not usable here). About $0.72 of real spend in all. The run
cap was $0.25 for steps 3 to 5, the cap in step 6 was $0.50 to bound the spend, and the figures
below are read from the rows.

| Step | What was seen                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2    | `--run-cap 0.25` printed `Run cap: $0.25` and `Monthly budget: $25.00 (default)`. `0.20` was refused with `Too small: expected number to be >=0.25`, `101` with `Too big: expected number to be <=100`, and `abc` with `Expected an amount such as 2.50, or default`. All three exited 1 and the stored cap stayed $0.25.                                                                                                                       |
| 3    | Issue #33 (one function) finished in one session: run 20018, $0.060342, pull request opened, three model calls, none unknown, and no refused call or 4xx in its log. Issue #35 finished under the cap too: run 20019, $0.137163. **Neither is the stop.** Issue #37 (six modules and exhaustive tests) was the one that hit it.                                                                                                                 |
| 4    | Run 20020 (issue #37), cap $0.25. Timeline: `Agent session 1`, `Agent session 1 ended: The session reached its share of the run's spending limit`, then `Too little of the run's $0.25 spending limit is left for another session`. No session 2 event, no pull request, no agent text. Failed, and "Try again" appeared. While it ran: `run_cap` 0.25, `budget_reserved` 0.25, `budget_reserved_month` 2026-12, `budget_limited_by` `run_cap`. |
| 5    | `budget_charged` equal to `cost`, $0.267760: **$0.0178 past the $0.25 allowance** (7.1 percent). Reservation columns null and the repo's reserved figure 0 after the settle. The repo's `budget_spent`, $0.718488, is exactly the four runs' charges added (0.060342 + 0.137163 + 0.267760 + 0.253223).                                                                                                                                         |
| 6    | **Differed:** the cap was $0.50, not the default $2, and "Try again" was the dashboard's request sent with `curl` (`POST /api/tickets/:id/retry`, with the dashboard's `Origin` header), not a click. Run 20021 snapshotted $0.50 and its meter started at $0. It stopped at $0.253223, **$0.0032 past** its $0.25 allowance, with `Too little of the run's $0.50 spending limit is left for another session`.                                  |
| 7    | `--monthly-budget 0.82` over a spend of $0.718488: the API showed the repo `usedUp` with `currency: USD`. Run 20022 was claimed and failed with `The repository's monthly budget is used up`, charged $0, and no `agent-factory-agent` container showed in any `docker ps` sample and no session start event was written.                                                                                                                       |
| 8    | `--run-cap default --monthly-budget default` printed `$2.00 (default)` and `$25.00 (default)`, and both overrides are null again.                                                                                                                                                                                                                                                                                                               |

What the run showed, and what is still open:

- **The session count over-counted a refused session.** The cards of runs 20020 and 20021 read `2 of
3 sessions` though session 2 never started, and the used-up run 20022 read `1 of 3` though no
  agent ran. The slot is counted before the reserve, so a refused reserve left it counted.
  **Fixed since:** a refused reserve gives the slot back with a fenced decrement
  (`releaseSessionFenced`), so `sessions_started` is the number of sessions that ran. Two
  integration tests pin it, and the fence and the floor at zero have their own.
- **The overshoot is smaller after the clamp.** $0.0178 and $0.0032 against $0.0214 before it, on
  the same $0.25 allowance. Two samples, not a bound: a call's input is still not bounded.
- **The clamp and the unreadable-body rule did not break real traffic.** Run 20018 logged no 4xx
  and no refused call, and its charge equals Claude Code's own `total_cost_usd` (about $0.0603419).
  That is Claude Code's figure and not the provider's usage page, so the comparison with the bill
  is still open.
- **A run still ends with money left.** Run 20021 stopped with $0.25 of its $0.50 cap unspent,
  but the message now says too little is left for another session, which is what happened.
- **The board in a browser** was seen after the runs ended: the strip reading `$0.47 of $25.00`,
  then `$0.72 of $0.82 · used up` with a red bar, the cards `$0.06 of $2.00 this run`, `$0.14 of
$0.25` and `$0.27 of $0.25` (the last with a red bar), and the ticket page's Runs table with
  `$0.25` and `$0.27` marked exact, the refused run reading "No usage yet", and a timeline of
  fixed messages only. Not seen: the "near" colour, or a meter moving while a session runs.
- **The repair loop still has not run for real.** Session 2 never started an agent in any run,
  and "Try again" has still only run through its request, never as a click.
- **Not run:** the two cases in item 5 below.
- **The worker logged `trace export failed`.** The `LANGFUSE_*` variables were set and the tracing
  profile was not running; it is not fatal and not about the budgets.

### What only the real thing can show

None of these is covered by a test. The two runs answered items 1 and 2 and part of item 4; items 3 and 5
are still open (see their results above).

1. **Claude Code on a 403.** The proxy refuses a spent session's next call with a 403
   (`allowance_spent`, or `unpriced_model`), because Claude Code is expected not to retry one. If
   it retries, waits or crashes without a clean exit, the session may outlive its refusal. Step 4
   shows it.
2. **How far a session overshoots.** The allowance is compared with the cost after each reply, and
   each call's output is clamped to what the allowance left pays for. Calls in flight are not
   subtracted and a call's input is not bounded, so the call in flight when it is spent is paid in
   full. The size of the overshoot against $0.25 is the number to record (step 5); the first run
   saw 9 to 24 percent before the clamp existed.
3. **The cost against the bill.** The run cap, the monthly budget and the strip all use the
   factory's price table. Nobody has compared that with the provider's usage page for a capped run
   (the same gap as in the headless acceptance above).
4. **The strip and the meter in a browser.** The component tests render them, and the polling test
   shows a changed spend, but the bar colours, the "used up" note and the meter's placement on the
   card and the ticket page have only been seen in jsdom.
5. **A monthly budget that stops a session part way, and a stream cut mid-reply.** A budget that
   gives a session less than its share ends it with the repository message; a reply cut after its
   first usage is counted from what was read. Neither is reached by the steps above. The first
   needs `--monthly-budget` set between $0.25 and the session's share ($0.67 for a $2 run cap)
   above the month's spend, and the second a deliberate network cut, so run them only if the owner
   wants them.

## Telegram (manual acceptance)

The Telegram tests stand in for Telegram and for GitHub's issues API. This list is what they cannot
prove, so run it with a real bot, the GitHub App and a private test repo before trusting the bot.

**It has not been run.** Nothing below has a result yet: each box is for whoever runs it, with
what to expect underneath. Treat all of it as unverified and expect to fix something. Assumptions
no test can check, and so what a failing step most likely points at:

- GitHub gives an installation token for one repo with `issues: write` only if the installation
  accepted the App's **Issues: Read and write** permission. Without it the token request is
  refused and the bot says GitHub refused.
- The `sender.login` of a webhook for a label the App added is `<slug>[bot]`. The trigger compares
  against exactly that, built from `GITHUB_APP_SLUG`.
- Telegram answers `getUpdates` and button presses as the adapter's zod schemas expect, and a long
  poll of 30 s holds on a real connection inside the 40 s request cap.

Use `claude-sonnet-5-5` only, as in the headless acceptance above, and the same private test repo.

### Set up

1. The App, the install, the allowlist and `.env` from the "GitHub intake" section of the
   [README](../../README.md), and the headless worker's variables from [Set up](#set-up)
   (`AGENT=claude-headless`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_PATH`, one model key,
   `FACTORY_AGENT_MODEL=claude-sonnet-5-5`). In the App's settings set Issues to **Read and
   write**, then accept the new permission on the installation: GitHub holds the change until the
   installation's owner approves it, and the bot cannot write issues before that.
2. A bot from BotFather and your own numeric Telegram user id, as in
   [Telegram bot](../../README.md#telegram-bot) in the README. Put `TELEGRAM_BOT_TOKEN`,
   `TELEGRAM_ALLOWED_USER_ID` and `GITHUB_APP_SLUG` in `.env`. Restart `pnpm dev` too: the API reads
   `GITHUB_APP_SLUG` as well, and without it the trigger ignores the App's own label.
3. Store a check that passes, for example `[{ "name": "test", "command": "pnpm test" }]`, with
   `pnpm repo:configure --repo owner/name --checks-file ./checks.json`.
4. `docker compose up -d --wait postgres && pnpm db:migrate && pnpm dev`, then `pnpm smee` in a
   second terminal, `AGENT=claude-headless pnpm worker` in a third and `pnpm telegram` in a
   fourth. The bot logs `telegram bot started`. A second Telegram account is needed for step 1.
5. In the bot's chat, send `/repo` and pick the test repo from the buttons.

### Procedure

**If any step fails, stop and bring it back.** Do not patch the bot or loosen the allowlist to make
it pass.

- [ ] **1. A stranger gets nothing.** Send any message to the bot from the second account. Expect
      no reply at all. `pnpm telegram` logs `telegram update not from the owner ignored` with
      three numbers (update, user and chat id) and nothing of the message, and
      `select count(*) from telegram_updates` did not grow.
- [ ] **2. A preview, and one issue.** From your account send two lines, a title and a body. Expect
      a preview ("New issue in owner/name", the title, the body) with Create issue and Cancel. Press
      Create issue twice, quickly. Expect one issue on GitHub, and a reply with its number and link
      ("Start build adds the factory label"); the second press must not open another.
- [ ] **3. Creating starts nothing; Start build does.** After step 2 the board shows no card and the
      issue has no `factory` label. Press Start build. Expect "Label added to #N. Waiting for the
      factory to queue it.", then within seconds "Build queued for #N." and a card in Queued. The
      issue's label was added by the App's bot (`<slug>[bot]`), and the ticket's first event reads
      `Ticket created from owner/name#N, labelled by <slug>[bot]`.
- [ ] **4. A pull request.** Let the run finish. Expect "Pull request #P for issue #N in
      owner/name is ready for review." with the pull request, issue and dashboard links
      (the dashboard link only with `FACTORY_DASHBOARD_URL`, and only where your phone can reach
      it). No notification contains the issue's title or body.
- [ ] **5. A failure, and Try again.** Close that pull request: expect "was closed without merging"
      and no button (the dashboard can still retry the ticket). Replace the stored check with
      `[{ "name": "always-fails", "command": "exit 1" }]`, then remove the `factory` label from the
      issue on GitHub and add it again. Expect the run to fail after three sessions and the message
      "Run failed for issue #N in owner/name." with `Reason: Gave up after 3 agent sessions`, the
      issue link, the dashboard link and a Try again button (no pull request link: the pull
      request number is read from the failed run, which published nothing). A reason is fixed text
      except for a check's name: a check that keeps failing ends sessions, so here the run reads
      "Gave up after 3 agent sessions", but a check that could not run at all would read
      `Check "always-fails" could not run`, with the name you configured for that repo. Restore
      the passing check, then press Try again. Expect the answer "Queued again", the buttons gone from that message,
      and a new run on the same `factory/issue-<n>` branch that reopens the same pull request ("is
      ready for review" again). On the ticket's timeline the event reads `Run queued again from
Telegram`, with actor `telegram`.
- [ ] **6. A restart replays nothing.** Stop `pnpm telegram` with one Ctrl-C and start it again.
      Expect no earlier notification or reply sent again.
      Send a new message: it gets its preview as before.
- [ ] **7. smee stopped.** Stop `pnpm smee`. Send a new message, press Create issue, then Start
      build. Expect "Label added to #N. Waiting for the factory to queue it.", and after about a
      minute "Label added to #N, but no ticket yet. Is `pnpm smee` running?". Start `pnpm smee`
      again, then remove the `factory` label from the issue and add it again (a new delivery; the
      one smee missed is not caught up). "Build queued" does not come (the watch is over) but the
      card appears.

When all seven pass, record the date, the model and what was seen under each step, as the
acceptance sections above do, and keep the failures that were found.

## Network isolation and host asks (manual acceptance)

Run against a private test repo with the real Telegram bot, on the headless worker.

1. **A clean run.** A ticket with no network need ends in a pull request.
2. **A refused host.** The timeline has only the fixed `host_refused` text, the host name is only in
   the run log, and the bot asks with Allow and Deny.
3. **Allow during a run.** Have the issue tell the agent to run
   `git ls-remote https://github.com/octocat/Hello-World HEAD` and retry every 60 s. Tap Allow: the
   retry succeeds without a new run.
4. **Allow after a failure.** Add that command as a check, let the run fail, then tap Allow on the
   question (not "Try again" on the failure notice): the ticket is queued again.

**Run on 2026-12-23 and 2026-12-25** (`claude-sonnet-5-5`, Colima):

- 1 and 2 passed. The run cost $0.06 in one session. It used a stand-in image and asked for
  `registry.npmjs.org`, which was npm's own update check. The image now turns that check off, and
  `smoke.test.ts` covers it.
- 3 passed on the real image: Allow arrived 36 s after the refusal, and the SHA in the pull request
  matched the real one.
- **4 has not run for real.** Every failed ticket was queued with "Try again", or Allow arrived
  while a run was still going. Only the integration tests cover it.

What the runs showed: three sessions against a refused check take under a minute, so Allow often
arrives after the run has failed. Each run that is refused asks again, and earlier questions stay
unanswered in the chat beside the failure notice's "Try again".

**Intermittent, cause unknown:** a gate once answered `unresolved` for its whole life under the full
docker suite. It was not reproduced in 8 full runs or 60 fresh gates, so nothing retries it.

## The factory on its own repository

Connect it like any other repository, then give it this repository's checks and the registry they
install from:

```bash
pnpm repo:configure --repo <owner>/agent-factory --checks-file .github/factory-checks.json --allow-host registry.npmjs.org
```

- **Label only issues you wrote**, or created from Telegram. The body is read again when a worker
  claims the run, so someone else's issue can be edited after you label it.
- Protect `master` with a required approval first.
- The checks leave out `pnpm test:integration` (a check container has no Postgres) and
  `pnpm test:docker`: run them yourself on a pull request that touches the API.
- `.github/factory-protected-paths` covers migrations, isolation, budgets, the guard itself and the
  lint, test and package configuration, so a run cannot add a dependency. It lists exact files: a
  new config file beside them, or a weakened test, still shows only in the diff.

## Running

```bash
pnpm test                                       # contracts, api unit, web
pnpm test:integration                           # api integration; Postgres must be running
pnpm --filter @agent-factory/api exec vitest run --project unit test/unit/worker-loop.test.ts
pnpm --filter @agent-factory/web exec vitest run test/board-screen.test.tsx
```

Before asking for approval to commit: `pnpm lint && pnpm format && pnpm typecheck && pnpm test`,
plus `pnpm test:integration` when the API changed.
