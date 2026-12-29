# Architecture

## Overview

One pnpm monorepo, four runtime pieces: the Fastify API, one or more workers, the React
dashboard, and Postgres, plus an optional fifth, the Telegram bot. The API, the workers and the bot
never talk to each other; Postgres is the queue. The one other thing the API and the workers share
is the workspaces directory, where a headless worker writes run logs and the API reads them.

```mermaid
flowchart TB
    subgraph browser["Browser"]
        UI["React 19 + TanStack Router/Query"]
    end

    subgraph api["API process: apps/api/src/server.ts"]
        R["Routes"]
        MED["Mediators"]
    end

    subgraph worker["Worker process(es): pnpm worker"]
        LOOP["worker-loop: poll, claim, work"]
        AGENT["CodingAgent: simulated, or claude-headless"]
        PROXY["Model proxy: holds the real key, meters usage, enforces the allowance"]
    end

    subgraph bot["Telegram bot process, optional: pnpm telegram"]
        TGLOOP["update loop, notification loop"]
    end

    CLI["cli/: pnpm intake:sample"]
    TGAPI["Telegram Bot API"]
    GH["GitHub, via smee.io: pnpm smee"]
    GHAPI["GitHub: API and git remote"]
    DOCKER["Docker: agent and check containers"]
    MODEL["Model API: Anthropic or OpenRouter"]
    LOGS[("Workspaces directory: run.log")]
    LANGFUSE["Langfuse: optional, local compose profile"]
    SKILL["Claude Code session: /factory skill"]
    MAN["Managers"]
    REPO["Repositories"]
    DB[("Postgres")]

    UI -->|"REST /api, polled"| R
    CLI -->|"POST /api/intake/issues"| R
    GH -->|"POST /api/github/webhooks"| R
    SKILL -->|"curl: intake, claim, steps, finish"| R
    R --> MED --> MAN
    LOOP --> MAN
    TGLOOP --> MAN
    TGLOOP -->|"long poll and send, outbound only"| TGAPI
    TGLOOP -->|"create issue, add label: Issues write"| GHAPI
    LOOP --> AGENT
    AGENT -->|"headless only: clone, push, open PR"| GHAPI
    AGENT -->|"headless only"| DOCKER
    DOCKER -->|"model calls, stand-in credential"| PROXY
    PROXY -->|"real credential swapped in"| MODEL
    AGENT -->|"headless only"| LOGS
    R -->|"GET /api/runs/:runId/log"| LOGS
    AGENT -->|"headless only, optional: one trace per run"| LANGFUSE
    UI -->|"Open trace link"| LANGFUSE
    MAN --> REPO --> DB
```

`pnpm dev` runs the API and the Vite dev server together; Vite proxies `/api` to the API. The
CLI reaches the API over HTTP, as GitHub's webhook does (through `pnpm smee`, see
[GitHub intake](#github-intake)), and so does a Claude Code session running the `/factory` skill
(see [External agents](#external-agents)). The worker is its own process with its own pool. With
`AGENT=claude-headless` it also drives Docker and GitHub (see
[The headless agent](#the-headless-agent)) and runs the model proxy that meters each run's token
use (see [Usage monitoring](#usage-monitoring)) and enforces its spending limits (see
[Limits and budgets](#limits-and-budgets)). If Langfuse is configured it also exports one trace
per run to it (see [Tracing](#tracing)); the API only builds the link to the trace. The Telegram bot
is a process of its own, with its own pool, that reaches Telegram and GitHub but is never reached
(see [Telegram](#telegram)).

`packages/contracts` holds the zod schemas the API and the web exchange (`ids`, `workflow`,
`repo`, `ticket`, `errors`).

---

## Layers

```
Routes → Mediators → Managers → Repositories → Adapters
```

Dependencies move **downward only**. Never skip a layer, never call upward.
`eslint.boundaries.mjs` (spread into `eslint.config.mjs`) enforces this with
`no-restricted-imports` for `cli/`, `worker/`, `telegram-bot/`, `routes/`, `plugins/`,
`mediators/`, `managers/` and `repositories/`, so a shortcut fails `pnpm lint`.

| Layer                           | May call                                | Must not                                                                  |
| ------------------------------- | --------------------------------------- | ------------------------------------------------------------------------- |
| **Routes**                      | Mediators                               | touch managers, repositories or adapters                                  |
| **CLI / worker / Telegram bot** | Managers ¹                              | touch repositories, adapters, mediators or routes                         |
| **Mediators**                   | Managers                                | touch repositories or adapters; import a sibling mediator                 |
| **Managers**                    | their own entity's Repository, Managers | call upward; touch another entity's repository; touch adapters ²          |
| **Repositories**                | the database through a `DbExecutor`     | call upward; import another repository (spanning tables is a manager job) |
| **Plugins**                     | adapters                                | reach managers, repositories or routes                                    |

¹ `worker/worker-runtime.ts` is a composition root: it builds the pool, the agent and the
adapters behind the headless agent's ports, so it is exempt, as `app.ts` is for the server.
`telegram-bot/telegram-runtime.ts` is the same for the bot: its pool and its Telegram and GitHub
adapters.
² The one exception is `withTransaction` from `postgres-adapter`: a manager owns the transaction
boundary, opens it, and hands the executor down.

### Entity and orchestrating managers

- **Entity managers** (`repo-`, `ticket-`, `run-`, `event-`, `delivery-`, `telegram-update-`,
  `telegram-draft-`, `telegram-state-` and `network-request-manager`) own one table and call only its repository. Lint pins each to its own repository. `run-manager.ts` re-exports
  `run-manager-usage.ts` (`recordAgentStart`, `recordUsage`, `recordFinalUsage` and
  `sumUsageByTicketIds`, over `run-usage-repository.ts`) and `run-manager-commits.ts`
  (`appendPushedCommit` and `findPushedCommitsForTicket`, over `run-pushed-commits-repository.ts`)
  and `run-manager-budget.ts` (`snapshotRunCap`, `recordReservation`, `recordCharge` and
  `chargeExpiredReservation`, over `run-budget-repository.ts`). They are split off only to keep
  `run-manager.ts` under the line limit; callers still write `runManager.recordUsage`.
  `run-manager-queue.ts` (`createOneIfNoneActive`, over `run-repository.ts`) is split off the same way.
  `repo-manager.ts` also owns `reserveBudget` and `releaseBudget`, over `repo-budget-repository.ts`.
- **`timeline-manager`** is the one way an event is written: `recordEvent` inserts the event and
  bumps the ticket's `updated_at`, moving its stage when the event changes it, so the board never
  lags the timeline. With `onlyFromStage` the stage moves only out of that one stage, decided in
  the same `UPDATE`: a headless run's end moves its ticket only out of `in_progress`.
- **Orchestrating managers** (`intake-`, `worker-`, `external-run-`, `board-`, `ticket-retry-`,
  `budget-`, `ticket-stop-`, `run-lease-manager`, the eight in `managers/github/` and the seven in `managers/telegram/`)
  own no table. They call entity managers, and open the transaction where several writes must land
  together. `ticket-retry-manager` is the dashboard's "Try again" and the bot's (see
  [Retry](#retry-from-the-dashboard)). `budget-manager` is the one place a run's reservation
  and its repo's counters are written together (see [Limits and budgets](#limits-and-budgets)). The GitHub ones live in
  `managers/github/`, so they carry no `github-` prefix: `webhook-manager` (the signed delivery and
  its dispatch), `installation-manager`, `trigger-manager`, `trigger-queue-manager`,
  `outcome-manager`, `review-trigger-manager` (a review that requests changes, see
  [Request changes](#request-changes)) and `merge-conflict-manager` (the badge, see
  [Merge conflicts](#merge-conflicts-on-open-pull-requests)). `run-pipeline/pipeline-manager` is
  the headless run. Its helpers sit beside
  it in `managers/github/run-pipeline/`: `prepare` and `issue-refresh` (before the first
  session), `starting-point`, `prepare-fresh`, `prepare-review`, `prepare-conflict`, `round-start`
  and `conversation` (where a run starts from, and the comments), `conflict-markers`, `session-loop`, `agent-session`, `session-checkouts`, `session-records`, `stage-patch`,
  `gate-guard`, `host-refusals` and `host-sync` (the gate, see [Asking for a host](#asking-for-a-host)),
  `agent-phase`, `agent-call`, `agent-access` (the proxy session and the usage writes around it),
  `session-budget` (the reserve, the settle and the budget stop), `usage-saver` and `checks` (the
  sessions), `publish` and the
  `publish-*` files (after the last one; `publish-tip` says which branch tips may be built on), `records`, `records-success`, `commit`, `context`,
  `repo-address` and `claim-tracing` (the claim's trace, see [Tracing](#tracing)).
  `managers/carried-round.ts` is the one rule for the review or conflict round a retried run takes, shared by
  `ticket-retry-manager` and `trigger-queue-manager`.
  `run-lease-manager` keeps the sweep's per-run decision in `run-lease-expiry`. The Telegram ones
  live in `managers/telegram/` and carry no prefix either: `update-router-manager`,
  `command-manager`, `issue-draft-manager`, `build-start-manager`, `ticket-retry-button-manager`,
  `host-decision-manager` and `notification-manager` (see [Telegram](#telegram)), with small helpers beside them
  (`draft-claim`, `issue-write`, `notification-text`, `repo-lookup`, `ticket-watch`).
  (`webhook-manager` is not `intake-manager`, which is the generic intake; `run-pipeline` is not
  `run-manager`, which owns the `runs` table.)
- **One import point.** `managers/index.ts` re-exports every manager as a namespace, and
  `managers/github/index.ts` the GitHub ones (`managers/telegram/index.ts` only what the bot
  process enters through, as `telegramManager`), so a mediator, the worker or the bot writes
  `import { githubManager } from '../managers/index.ts'` and calls
  `githubManager.webhookManager.receiveDelivery(…)`. The run-pipeline helpers stay internal. A
  manager never imports a barrel, because the barrel loads every manager and the import would
  loop; `eslint.boundaries.mjs` rejects it. Nothing forces an outside layer to use the barrel,
  and tests import the unit under test directly.

### Errors

Errors bubble to the one handler in `routes/error-handlers/error-handler.ts`, which maps them to
the `{ error: { code, message } }` envelope from `packages/contracts/src/errors.ts`. Routes never
catch. The codes are `invalid_request` (400; 409 for a run conflict, a refused retry or a refused
conflict run; 429 for either past the repo's daily run limit), `unauthorized` (401), `not_found` and `internal`.

---

## Intake, claim, run

```mermaid
sequenceDiagram
    participant C as CLI / caller
    participant A as API
    participant DB as Postgres
    participant W as Worker (any of N)
    participant G as CodingAgent

    C->>A: POST /api/intake/issues
    A->>DB: tx: upsert repo, INSERT ticket ON CONFLICT DO NOTHING
    alt ticket inserted
        A->>DB: INSERT run (queued), events ticket_created, run_queued
        A-->>C: 201 created
    else unique constraint hit
        A->>DB: INSERT event duplicate_ignored
        A-->>C: 200 not created
    end

    loop every WORKER_POLL_INTERVAL_MS
        W->>DB: tx: UPDATE run ... FOR UPDATE SKIP LOCKED, event run_claimed, ticket stage in_progress
        alt run claimed
            W->>G: workTicket({ ticket, brief, workspacePath, signal, writeLog, reportStep })
            G-->>W: reportStep: file_inspected, edit_prepared, check_ran
            W->>DB: one tx per step, one event each
            G-->>W: outcome
            W->>DB: tx: run succeeded or failed, event run_finished, ticket stage done or failed
        end
    end
```

- **Dedupe.** `UNIQUE (repo_id, issue_number)` decides who creates the ticket. A concurrent loser's
  insert waits for the winner's commit and then finds the row (`READ COMMITTED`), so N concurrent
  submissions give one ticket, one run and N-1 `duplicate_ignored` events.
- **Claim.** One `UPDATE` with `FOR UPDATE SKIP LOCKED` picks the oldest queued run whose repo is
  `connected` and whose `sessions_started` is below `MAX_AGENT_SESSIONS` (3), and stamps
  `claimed_at` and `heartbeat_at`. The same statement adds one to `claim_count` (claims) and one to
  `sessions_started` (the session this claim starts). Concurrent workers each take a different run;
  none waits and none takes one twice. A run of a disconnected repo is skipped and stays queued,
  and so is one that used up its sessions.
- **In flight.** The first SIGINT or SIGTERM aborts the idle sleep and the worker's `AbortSignal`.
  A second one at least `SIGINT_DEBOUNCE_MS` (1 s) later exits at once with code 130
  (`SIGINT_EXIT_CODE`); an earlier one is the same keypress, because `pnpm` forwards Ctrl-C and the
  worker receives SIGINT twice within milliseconds. What the first signal does depends on the
  agent. The simulated agent is never aborted: its run reaches the final state, then the worker
  logs `stopped` and exits. The headless agent is stopped through the signal (see
  [Signals](#signals)). A second signal abandons whatever is running: a simulated run stays
  `running` and blocks its ticket (`runs_one_active_per_ticket`) until someone edits the row, and
  a headless run is ended by the lease sweep (queued again if it has sessions left, see
  [Lease and sweep](#lease-and-sweep)). A second SIGTERM also exits 130, not 143.
- **Failure.** An agent that throws fails the run with a fixed message; the error text goes to the
  log, not the timeline.

## External agents

A Claude Code session can own a ticket instead of the worker. The `/factory` skill
(`skills/factory/SKILL.md`) drives it with `curl`, and the dashboard follows through the same
events the worker writes. This is a second seam beside `CodingAgent`: the session pushes its own
steps over HTTP, so `worker-manager` is not involved.

```mermaid
sequenceDiagram
    participant S as /factory skill (Claude Code)
    participant A as API
    participant DB as Postgres
    participant W as Worker (simulated)

    S->>A: POST /api/intake/issues { ..., agent: "claude-code" }
    A->>DB: tx: INSERT run (queued, agent = claude-code), events
    Note over W,DB: the worker's claim skips runs reserved for another agent
    S->>A: POST /api/tickets/:ticketId/claim { agent, sessionId }
    A->>DB: tx: UPDATE run ... FOR UPDATE SKIP LOCKED, event run_claimed, ticket stage in_progress
    A-->>S: { runId }
    loop each file read, edit or check
        S->>A: POST /api/runs/:runId/steps
        A->>DB: tx: lock the run row, one event with source agent_reported
        A-->>S: 201 { eventId }
    end
    S->>A: POST /api/runs/:runId/finish { status }
    A->>DB: tx: lock the run row, run succeeded or failed, event run_finished, ticket stage done or failed
    A-->>S: { runId, status }
```

- **Reservation.** Intake takes an optional `agent` and stores it in `runs.agent` on the queued
  run; there is no new column. The name matches `[a-z][a-z0-9-]{0,31}`, and `simulated` is refused:
  the badge reads this column, so a client must not be able to claim it.
- **The worker claim filter.** `claimNextQueued` only sees runs that are unreserved or reserved
  for the worker's own agent, and the filter sits inside the `SKIP LOCKED` subquery. A run
  reserved for `claude-code` is invisible to the simulated worker, so the worker never claims it
  and strands it.
- **Claim by ticket.** `claimQueuedForAgent` is the same single `UPDATE`, scoped to one ticket and
  one reserved agent. It sets `worker_id` to the session id and leaves `agent` alone. Re-submitting
  an issue returns `created: false`, and the skill still claims: the claim finds the queued run if
  nobody has taken it. It skips a repo that is not `connected`, like the worker's claim.
- **409 means "not yours".** A claim that finds no queued run reserved for that agent answers 409,
  whether the ticket is missing, the run is unreserved, another agent holds it or it was already
  claimed. The statement cannot tell them apart and the answer does not try. Steps and finish
  answer 404 for an unknown run and 409, naming its status, when the run is not `running`. They
  also answer 409 for a run that is not an external agent's (`agent` null or `simulated`): the
  worker owns those, and a second `run_finished` would break the one-finish rule. Every 409 uses
  the `invalid_request` code (`RunConflictError`).
- **`FOR UPDATE` on steps and finish.** Both lock the run row inside their transaction
  (`findOneForUpdate`) before checking its status. Two finishes: the second waits, then finds the
  run finished and gets 409. A step that races a finish either lands before `run_finished` or finds
  the run closed and gets 409, so no step follows `run_finished` on the timeline.
- **`source: agent_reported` is the server's word.** Agent events are `simulated: false` and carry
  `payload.source = "agent_reported"`. The step schema drops any client `payload`; `check_ran`
  takes `command` and `exitCode` fields and the server builds the payload from them. A message is
  1 to 500 characters with no NUL. The `run_finished` message is composed by the server ("agent
  reported success" or "failure"), so agent text and agent errors never reach the timeline.
- **No auth, no sweep.** Past the [Host check](#trust-boundaries), the API trusts anyone who can
  reach it, as the intake does. A session that dies leaves its run `running`; nothing times it
  out, retries it or cancels it. The lease sweep covers `claude-headless` runs only.

## GitHub intake

GitHub is a third intake source beside the CLI and the skill: a signed webhook turns a `factory`
label into a queued ticket. With `AGENT=claude-headless` a worker works those tickets (see
[The headless agent](#the-headless-agent)); the server itself makes no call to GitHub. Two
deliveries act on a pull request: `pull_request.closed` moves the ticket to Done or Failed, and a
review that requests changes queues the ticket again ([Request changes](#request-changes)).

```mermaid
sequenceDiagram
    participant S as smee.io, via pnpm smee
    participant P as webhook plugin
    participant M as webhook-manager
    participant DB as Postgres

    S->>P: POST /api/github/webhooks, raw body + X-Hub-Signature-256
    alt signature missing or wrong
        P-->>S: 401, nothing stored
    end
    P->>P: parse the event and the body (400 if a handled payload is malformed)
    P->>M: receiveDelivery
    M->>DB: tx: INSERT deliveries ON CONFLICT DO NOTHING
    alt delivery id already stored
        M-->>S: 200 { duplicate: true }
    else new delivery
        M->>DB: same tx: connect, disconnect, trigger or record a closed PR
        M-->>S: 202 handled, or 200 ignored
    end
```

- **Config.** `GITHUB_WEBHOOK_SECRET` (at least 16 characters) and `FACTORY_GITHUB_OWNER` are set
  together or not at all; `loadConfig` fails if only one is. With both, `AppConfig.github` is
  `{ webhookSecret, owner, appBotLogin }`, the owner lowercased because GitHub logins are
  case-insensitive. `appBotLogin` is `GITHUB_APP_SLUG` lowercased plus `[bot]`, the login GitHub
  gives the App's own label, and `null` when no slug is set. With neither the secret nor the owner
  it is `null`, and the route is not registered at all: there is nothing to verify a delivery
  against. `SMEE_URL` (https) is the smee.io channel that `pnpm smee` forwards from.
- **`.env`.** The API scripts (`dev`, `start`, `worker`, `intake:sample`, `repo:configure`,
  `smee`, `db:migrate`) load the repo-root `.env` with `--env-file-if-exists`; a variable already
  set in the shell wins. `.env.example` lists every GitHub intake variable, including the headless
  worker's. The API shares `loadConfig` with the worker, so `AGENT=claude-headless` in `.env` makes
  the API demand the headless variables too (see [Run log route](#trust-boundaries)).
- **Signature.** `verifyGithubSignature` (`routes/github-signature.ts`) takes the raw body and the
  `X-Hub-Signature-256` header and returns a boolean. It compares the HMAC-SHA256 with
  `timingSafeEqual`, checking lengths first because that call throws on unequal ones. A missing,
  malformed or wrong header is `false`, never an exception, and the plugin treats a header sent twice
  as unsigned. The check runs in a `preValidation` hook, ahead of the header schema, so an unsigned
  request is a 401 whatever its headers say. The log line names the delivery id (cut to the column width) and nothing from the
  body, the signature or the secret.
- **The scoped raw-body parser.** The HMAC needs the bytes as received, so
  `githubWebhookPlugin` replaces `application/json` with a parser that keeps the body as a
  `Buffer` and sets its own limit, `GITHUB_WEBHOOK_BODY_LIMIT_BYTES` (1 MiB: an installation event
  lists every repository it covers). The plugin is encapsulated, so the other routes keep the JSON
  parser and the lower global limit. The body is buffered whole to be verified, which is why the
  limit is still bounded.
- **Payloads.** `parseGithubWebhook` (`routes/schemas/github-webhook.ts`, with the installation and
  issue schemas beside it) turns the event name and raw body into `{ action, webhook }`. `webhook`
  is the `GithubWebhook` union in `entities/github-webhook.ts`: `ping`, `installation_added`,
  `installation_removed`, `issue_labeled`, `pull_request_closed`, `pull_request_review`, or `ignored` for any event and
  action it has no schema for. A handled event whose payload fails its schema throws `InvalidWebhookPayloadError` (400)
  before the transaction opens, so no delivery row is stored and GitHub's redelivery after a fix
  is processed. The message names the failing path and never quotes payload text, because the body
  is untrusted. Issue text GitHub allows but the columns do not is cleaned, not refused: NUL
  removed, title cut to 256 characters, body to `ISSUE_BODY_SNAPSHOT_MAX_LENGTH` (60,000), the
  first 100 labels kept. Logins and repo names must match GitHub's own patterns
  (`routes/schemas/github-names.ts`), which is why a login with an underscore is a 400.
- **Delivery, then dispatch.** The mediator hands the delivery to `webhook-manager`, which
  opens one transaction. `delivery-manager.createOne` inserts the delivery id with
  `ON CONFLICT DO NOTHING`; no row means a redelivery, answered `{ duplicate: true }` with nothing
  else done. The unique constraint decides, never a read. A crash rolls the delivery row back with
  the work, so GitHub's redelivery is processed normally. The dispatch `switch` has no default:
  a new webhook kind is a compile error until it is handled or ignored.

| Webhook kind                                                                       | Handler                                   | Effect                                                                                                                                       |
| ---------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `installation.created`, `installation_repositories.added`                          | `installation-manager.connectRepos`       | Only if the account login is `FACTORY_GITHUB_OWNER`: upsert each repo by `github_id` as `connected`, set `installation_id`, allow the owner. |
| `installation.deleted`, `installation_repositories.removed`                        | `installation-manager.disconnectRepos`    | `disconnected` for the repos tied to that installation (all of them for `deleted`). Not gated on the owner.                                  |
| `issues.labeled`                                                                   | `trigger-manager.triggerFromLabel`        | The trigger below.                                                                                                                           |
| `pull_request.closed`                                                              | `outcome-manager.recordPullRequestClosed` | The outcome below.                                                                                                                           |
| `pull_request_review.submitted`, `changes_requested`, on a `factory/issue-` branch | `review-trigger-manager.queueReviewRound` | A review round, see [Request changes](#request-changes).                                                                                     |
| `ping` and every other event                                                       | none                                      | 200 `ignored`; the delivery row is still stored.                                                                                             |

- **The trigger.** `triggerFromLabel` compares the label (case-insensitively) with
  `FACTORY_LABEL`, then needs the repo to exist and be `connected`, the sender (lowercased) to be in
  `repos.allowed_senders` or to be the App's own bot (see [The App-bot sender rule](#the-app-bot-sender-rule)),
  and fewer than `MAX_RUNS_PER_REPO_PER_DAY` (20) runs created for the
  repo in the last 24 hours. Any other label is 200 `ignored` without a log line; each of the other
  refusals is 200 `ignored`, logs `{ deliveryId, event, action, repo, issue, sender, reason }`, and
  writes no ticket and no event, so a stranger cannot make cards appear. The cap is counted before the insert, so a race can exceed it. `queueTicket` in
  `trigger-queue-manager` then inserts the ticket with `ON CONFLICT DO NOTHING`:
  - a new ticket gets a queued run reserved for `claude-headless`, and the events `ticket_created`
    and `run_queued`;
  - an existing `failed` ticket is retried: a new run, the issue snapshot refreshed, the stage back
    to `queued`;
  - an existing ticket in any other stage records `duplicate_ignored` with the reason, and starts
    nothing.

  The stage only picks the message and whether to retry. `runManager.createOneIfNoneActive` inserts the run
  with `ON CONFLICT ... DO NOTHING` on `runs_one_active_per_ticket`, so two deliveries racing for
  one ticket leave one active run. Events carry the actor `github-webhook`, `simulated: false` and
  `payload { source: 'webhook', deliveryId }`; their messages are templates built from the repo,
  the issue number and the sender, never from issue text.

- **The outcome.** Only a head ref starting with `FACTORY_BRANCH_PREFIX` (`factory/issue-`) is
  considered; any other pull request is 200 `ignored`, as is one no run owns. One issue has one
  pull request across all its runs, so several runs can carry the same number; `recordPullRequestClosed`
  finds the newest of them by the repo's `github_id` and the PR number
  (`runManager.findOneByPullRequest`, newest run first) and, in the delivery's transaction, records `pull_request_merged` with the
  ticket moved to `done`, or `pull_request_closed` (closed without merging) with it moved to
  `failed`. The messages carry the PR number and nothing else. Events carry the actor
  `github-webhook`, `simulated: false` and `payload { source: 'webhook', deliveryId }`. A relabel on
  a failed ticket retries it, as the dashboard's "Try again" does. The outcome is final: a retry
  that was running when it landed (and may not hold the number yet, so the outcome lands on an
  older run) still writes its own run and events, but leaves the stage the outcome set.
- **Managers.** `webhook-manager`, `installation-manager`, `trigger-manager`,
  `trigger-queue-manager` and `outcome-manager` are orchestrating: they own no table
  and import only managers and `withTransaction`. `delivery-manager` is an entity manager for `deliveries`, pinned to
  `delivery-repository` in `eslint.boundaries.mjs`. The route calls `github-webhook-mediator`,
  which only forwards to `webhook-manager`.
- **Repo config.** `PATCH /api/repos/:repoId/config` (`routes/repo-routes.ts`, through
  `repo-config-mediator` and `repo-manager`) edits a repo's allowlist and its check commands. It is
  what `pnpm repo:configure` calls, after looking the repo id up in `GET /api/repos`. Logins are
  stored lowercased. The allowlist takes plain logins only: a bot sender (`app[bot]`) parses, but can
  never be on the allowlist. The one bot the trigger accepts is the factory's own App, by the rule
  above, never through the allowlist; any other bot's label is ignored.
- **Reserved agent name.** `HEADLESS_AGENT_NAME` (`claude-headless`, `entities/coding-agent.ts`)
  is reserved like `simulated`: `AgentNameSchema` refuses it on intake and on a `/factory` claim,
  so only a signed webhook can queue a run for it. The simulated worker's claim sees only
  unreserved runs and runs reserved for its own name, so it never takes one; a worker started
  with `AGENT=claude-headless` takes only runs reserved for `claude-headless`. With no such worker
  running, a ticket queued by a label stays Queued.
- **Stored states with no writer.** `repos.default_branch` and `repos.mcp_servers` exist in the
  schema and nothing stores them. The headless run reads `default_branch` when it is set and asks
  GitHub when it is not, which today is always. The Review column, the `pull_request_*` event types
  and `runs.branch`, `runs.pull_request_*`, `runs.workspace_path` and `runs.log_path` are written by
  the headless run and the outcome webhook. A relabel of a ticket in review is answered with
  `duplicate_ignored`. See [`database.md`](database.md).

## Request changes

Submitting a review with **Request changes** on a factory pull request sends the ticket back to the
agent. An approval, a plain comment or a single line comment starts nothing.

```mermaid
sequenceDiagram
    participant GH as GitHub
    participant A as API
    participant DB as Postgres
    participant W as Headless worker

    GH->>A: pull_request_review.submitted, changes_requested
    A->>DB: same tx as the delivery: queued run with review_id and reviewed_commit, ticket queued
    W->>DB: claim
    W->>GH: issue, comments, review, line comments, clone, branch tip
    alt pull request closed, or branch moved since the review
        W->>DB: run failed before any agent session
    else
        W->>W: sessions start from the reviewed code, on its merge base with the default branch
        W->>GH: one commit on the branch tip, pushed without force
        W->>DB: ticket review
    end
```

- **What queues a run.** The repo is connected, the sender is in its allowed senders (the App's bot
  has no exemption here) and a run of this repo owns the pull request number. A Done ticket is
  ignored, and so is a review whose pull request is not open. An active run or the daily limit writes `duplicate_ignored` with a fixed "not started"
  message and queues nothing; request changes again later. The webhook never reads the review's text.
- **What is stored.** Only `runs.review_id` and `runs.reviewed_commit`. Comment text is fetched when
  the run starts and is never stored, logged or put on the timeline or a trace.
- **Where the run starts.** The base commit is the merge base of the default branch and the reviewed
  commit, and the first session starts from the reviewed code as a patch on it. Checks, both gates
  and budgets apply as on any run; protected paths are read from the default branch's head. A
  session that leaves the code exactly as reviewed "changed nothing", so a review that asks to undo
  every change counts as the agent changing nothing.
- **Refused before any session**, with a fixed message: the pull request is not open; the branch tip
  is neither the reviewed commit nor one pushed for this review; the pull request already changes
  `.github/` or a protected file, or its diff names one (the gate every session's patch passes reads
  the text, so a line that only quotes such a header counts); its diff is too large or not UTF-8; the review body and line
  comments together pass 20,000 characters (`CONVERSATION_SOURCE_MAX_LENGTH`).
- **Publish.** The tip is checked again, and the new commit has the tip as its only parent.
- **Comments, on every headless run.** Issue comments by allowed senders reach the agent. A review
  run also gets the review, its line comments and the pull request's conversation comments by
  allowed senders. All sit in escaped untrusted blocks; each comment thread keeps its newest 20,000
  characters. Only 1,000 comments of a list are read: the oldest of an issue or pull request thread,
  the newest of the line comments (counted over the whole pull request). A failed read ends the run "Could not clone the repository".
- **A failed round** is repeated by "Try again" or by re-adding the label: both carry the review
  unless the pull request was closed or merged after the latest run was queued. A reopen writes no
  event, so a review requested after it is still carried.
- **Starting over** means closing the pull request: the next run starts from the default branch, so
  the owner's commits on the branch stay only in its history. That works when the tip is a factory
  commit. A run with no review that finds any other tip is refused before any session with "The
  branch has commits the factory didn't make", pull request open or closed; deleting the branch is
  the way out. Publish checks the tip again.
- **A reopened pull request.** A run with no review is refused before any session while the pull
  request is open and the branch tip is a commit a review round or a conflict run pushed, because
  publishing from the default branch would drop the owner's changes. This is checked at prepare only.

## Resolve conflicts

A conflict run merges the default branch into a factory pull request and has the agent resolve what
git could not. Nothing starts it but `POST /api/tickets/:ticketId/resolve-conflicts` (no body, 202
`{ runId }`, the same guard as [the retry route](#trust-boundaries)). There is no button yet.

```mermaid
sequenceDiagram
    participant C as Caller
    participant A as API
    participant DB as Postgres
    participant W as Headless worker
    participant GH as GitHub

    C->>A: POST resolve-conflicts
    A->>DB: queued run with resolves_conflicts, ticket queued
    W->>DB: claim
    W->>GH: issue, comments, clone, pull request, branch tip
    W->>W: git merge-tree of the default head and the tip
    alt closed, unmarkable conflict, or guarded file
        W->>DB: run failed before any agent session
    else
        W->>W: sessions start from the merged tree, markers checked before the checks
        W->>GH: merge commit on the tip, pushed without force
        W->>DB: ticket review
    end
```

- **What queues a run** (`conflict-run-manager`, in this order). A queued or running run refuses
  ("A run is already active"); then the ticket must be in Review with the conflict flag and a
  latest run of the headless agent ("There is no conflict to resolve", also the board's
  `conflictsResolvable`), the repo connected ("The repo is not connected") and under its daily run
  limit ("The repo reached its daily run limit", 429). The rest answer 409. The unique index on
  active runs settles two requests at once. It writes `run_queued` with a fixed message.
- **Where the run starts** (`prepare-conflict`). The pull request must be open. Whatever is at the
  branch tip is taken, hand-made commits included. `git merge-tree --write-tree` merges the default
  head and that tip without a working tree; the first session starts from the default head plus the
  diff to that tree, conflict markers included.
- **Refused before any session:** the pull request is closed or its branch gone; a conflict markers
  cannot show (binary, deleted or renamed, or anything but two regular files of one mode); the
  merged result differs from the default head in `.github/` or a protected path; the diff is too
  large or not UTF-8. A closed issue stops it as any run.
- **A clean merge** (the default branch moved since the conflict was seen) still runs one session.
- **The prompt** says to keep both sides' behaviour and lists the conflicting paths in an untrusted
  block. The issue's comments are included; no review or pull request comments are.
- **Markers** (`conflict-markers`). Before the checks, the resulting tree is searched, not the
  patch (`.gitattributes` can turn a patch into base85). A `<<<<<<<` line naming the default head,
  or `>>>>>>>` naming the merged tip, fails the session, as does a `=======` line in a conflicting
  file, unless a parent has that exact line in that file. The next session starts with the patch.
  Not caught: a separator the parent file already had, and a diff3 `|||||||` section.
- **Publish.** The tip must still be the one merged, or a commit this run pushed; otherwise nothing
  is pushed and the run fails. The commit's parents are the tip and the default head the run
  started on, so a default branch that moved since can conflict again.
- **A failed run** is repeated by "Try again" or by re-adding the label, as a conflict run, by the
  same rule that carries a review ([Request changes](#request-changes)).

## The headless agent

`AGENT=claude-headless` replaces the simulated agent with a real run: Claude Code in a Docker
container, the repo's checks in more containers, a pushed branch and a pull request. The worker is
the only process that touches Docker, git or GitHub, and it does so through ports built in
`worker/worker-runtime.ts`, so every manager test runs against fakes.

```mermaid
sequenceDiagram
    participant W as Headless worker
    participant DB as Postgres
    participant GH as GitHub
    participant D as Docker, the agent image

    W->>DB: claim: run_claimed, ticket in_progress, heartbeat_at set, claim and session counted
    W->>DB: fenced: workspace_path, log_path
    W->>GH: installation token, the issue (a closed one stops the run), default branch, comments
    W->>GH: git clone into base/, which no container sees
    W->>DB: fenced: branch factory/issue-N
    loop each session, until one passes its checks or 3 are spent
        W->>DB: agent_session_started
        W->>W: session/ cloned from base/, the kept patch applied
        W->>W: open the model session: a stand-in credential
        W->>DB: fenced: agent_started_at, usage totals carried over
        W->>D: claude -p, prompt on stdin, stream-json lines become steps
        D->>W: model calls through the proxy, metered
        W->>DB: fenced: running totals, then the final usage
        W->>D: export patch: git add -A, git diff --cached
        W->>W: gate 1 on the patch
        W->>W: checks/ cloned from base/, the patch applied
        loop each repo check
            W->>D: sh -c command, its own container
            W->>DB: check_ran
        end
        W->>DB: a failed session: agent_session_ended, the next brief carries the failure
    end
    W->>W: publish/ cloned fresh, the patch applied, its tree must be the tested tree
    W->>GH: fetch the branch tip; refuse a commit the factory did not make
    W->>W: merge commit onto the tip, gate 2 on what it changes
    W->>DB: fenced: pushed_commits
    W->>GH: git push without force, then open, update or reopen the PR
    W->>DB: fenced: PR number and url
    W->>GH: request review
    W->>DB: fenced: succeeded, then pull_request_opened, updated or reopened and run_finished, ticket review
```

- **Wiring.** `WIRINGS` in `worker-runtime.ts` maps `AGENT` to the agent and, for
  `claude-headless`, a `HeadlessWiring`: the ports, the model proxy, the owner
  (`FACTORY_GITHUB_OWNER`, who gets the review request) and the secrets to redact (the model key,
  the webhook secret, the App's private key and `FACTORY_API_TOKEN`; each run adds its stand-in
  credential, see [Usage monitoring](#usage-monitoring)). Wiring also gets the worker's instance
  id, which labels its containers. The key file is read once at start; an unreadable file is a
  startup error with a fixed message that does not quote the path. Wiring is built before the
  database pool, so a bad configuration leaves no connection open.
- **Ports** (`entities/run-ports.ts`, bundled as `RunPorts`; `git-round-port.ts` and
  `github-conversation-port.ts` are parts of `GitPort` and `GithubPort`). A manager sees only the types; each
  adapter owns its own timeout.

| Port                   | Does                                                                                                                                   | Adapter                                                                                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WorkspacePort`        | `<instance id>/run-<id>/` under `FACTORY_WORKSPACES_DIR`: `run.log` and, per claim, `claim-<n>/{base,session,checks,publish,control}/` | `workspace-adapter.ts`                                                                                                                                                               |
| `SandboxPort`          | `runCheck` (in the check checkout) and `exportPatch` (of the session checkout), one container each                                     | `sandbox-adapter.ts`                                                                                                                                                                 |
| `GitPort`              | clone, branch, head, local clone, apply a patch to the index, commit a tree, fetch a branch tip, push without force, path gates        | `adapters/git/`: `git-adapter.ts`, `git-round-operations.ts` (merge base, diff), `git-checkout-operations.ts`, `git-remote-operations.ts`, `git-runner.ts`, `git-patch-*.ts`         |
| `GithubPort`           | installation token, default branch, bot identity, the issue, find, open and update (or reopen) a PR, request review                    | `adapters/github/`: `github-app-adapter.ts`, `github-conversation.ts` (comments, review), `github-pull-requests.ts`, `github-app-jwt.ts`, `github-request.ts`, `github-repo-slug.ts` |
| `ModelAccessPort`      | open a run's model session (env, secrets, billing); close it for the run's usage                                                       | `adapters/model/`: `model-access-adapter.ts`, over `model-proxy.ts`                                                                                                                  |
| `ContainerJanitorPort` | list this instance's labelled containers; remove named ones                                                                            | `adapters/docker/`: `docker-janitor-adapter.ts`                                                                                                                                      |
| `MountCheckPort`       | at start, prove the Docker VM sees `FACTORY_WORKSPACES_DIR` through the agent's mount                                                  | `adapters/docker/`: `mount-check-adapter.ts`                                                                                                                                         |
| `RunLogPort`           | open the redacting run log                                                                                                             | `run-log-adapter.ts`                                                                                                                                                                 |
| `RunTracingPort`       | a new trace id (null when off), one `ClaimTrace` per claim, a bounded shutdown flush                                                   | `adapters/tracing/`: `langfuse-tracing-adapter.ts`, `otel-run-tracing.ts`, `claim-trace.ts`, `trace-attributes.ts`, or `no-tracing-adapter.ts`                                       |

Both the agent and the sandbox start containers through `RunContainer`
(`entities/container-runner.ts`, implemented by `adapters/docker/docker-adapter.ts`), and every container they
start carries labels ([Labels and the janitor](#labels-and-the-janitor)). The model proxy is not a
port: `ModelAccessHost` (`start`, `stop`) is the worker's own, and no manager starts it.

- **One run, in order.** `headless-worker.ts` claims through `claimNextRun`, `headless-run.ts`
  starts the heartbeat and `pipeline-manager.workClaimedHeadlessRun` does the work:
  1. Remove the checkouts of the ticket's earlier runs, their logs stay (best effort).
  2. A repo with no checks fails here, "No checks configured for this repo", before anything is
     cloned or spent.
  3. Prepare this claim's directories (`run-<id>/claim-<n>/`) and open the run log. Record
     `workspace_path` (the session checkout) and `log_path`.
  4. Mint an installation token for that one repo (`contents` and `pull_requests` write, `issues`
     read) and fetch the issue. A closed issue fails the run "The issue is closed on GitHub"
     before a session is spent; otherwise the ticket's title and body are refreshed from GitHub
     (the stored labels stay), so the agent and the pull request work from the issue as it is now.
     Take the default branch from `repos.default_branch` or, when it is null, from GitHub, and
     clone it single-branch into `base/` with the token in an `http.extraheader`, never in the URL
     or the stored config. The header reaches git through the environment (`GIT_CONFIG_COUNT`,
     `GIT_CONFIG_KEY_0`, `GIT_CONFIG_VALUE_0`, git 2.31 or later), never its argv, where `ps`
     would show it. The commit `base/` is at is the base commit. Record the branch
     `factory/issue-<n>`: it has no run id, because every run of the issue uses the same branch.
     Then fetch the comments, and for a review run set up the round
     ([Request changes](#request-changes)).
  5. Run the session loop (the next bullet). It starts at the number the claim already
     counted. Each session runs the agent in its container, between opening the run's model
     session and saving its usage ([The model-access seam](#the-model-access-seam)), with stream
     lines becoming steps (see below); then exports the patch and checks it (gate 1), before any
     check runs, so files a check leaves behind (`dist/`, `coverage/`, a changed lockfile) never
     reach the pull request; then runs each check in its own container, on the check checkout.
     The first check that does not pass ends the round.
  6. A session whose checks all pass ends the loop. Its patch, the tree the patch makes on the
     base commit (the tested tree) and each check's exit code are what gets published.
  7. Publish (see "Publish and the branch" below): commit the tested tree onto the branch, push it
     without force, then open, update or reopen the pull request (title is the issue's; body
     lists each check's exit and ends `Closes #<n>`), then request a review from
     `FACTORY_GITHUB_OWNER`.
  8. Record `pull_request_number` and `pull_request_url` as soon as the pull request exists. A
     review request that fails on every attempt fails the run "Publishing to GitHub failed", but
     the run keeps the pull request, so closing it still moves the ticket.
  9. Finish the run `succeeded`, write `pull_request_opened`, `pull_request_updated` or
     `pull_request_reopened` (stage `review`, unless a pull request outcome moved the ticket
     while the run was in flight) then `run_finished`, and remove every `claim-<n>/`
     directory. The log stays. A run that fails keeps its checkouts for a post-mortem (the ticket
     page shows the path) until the ticket's next run removes them, or the retention does. The
     next run never removes the log: only the retention, with the rest of the run directory. A try
     that follows one which made the pull request finds it open; the event still says what the
     first try of this claim did, so a pull request this claim opened is recorded as opened, once.
     If the claim dies after opening it, the run's next claim finds it open and records an update.
- **The session loop.** A run has at most `MAX_AGENT_SESSIONS` (3) agent sessions, counted over
  all its claims in `runs.sessions_started`: the claim counts the first, and each later one is
  counted by a fenced update that refuses past the cap. A session the budget refuses at its
  reserve never ran, so the slot counted for it is given back by a fenced decrement and the count
  stays the number of sessions that ran. A session is one agent run in a fresh
  `session/` checkout (a local clone of `base/` at the base commit, with the patch the previous
  session left applied, if it left one). It writes `agent_session_started`, "Agent session N"
  followed by the reason when it is not the first: "repair after a failed check", "retry after an
  agent failure" or "restart after the worker stopped" (a claim after the first). A session that
  fails writes `agent_session_ended`, "Agent session N ended: " and one of the `RUN_FAILURES`
  texts, and the next one starts with a brief (`SessionBrief`, `entities/coding-agent.ts`):
  - **repair**, after a check that failed or timed out: the check's name and the last
    `CHECK_OUTPUT_TAIL_CHARACTERS` (10,000) of its output, redacted, inside `untrusted_check_output`
    delimiters like the issue's;
  - **retry**, after the agent stopped with an error, hit its limit or changed nothing: the fixed
    failure text. When the agent hit its time or turn limit, or spent its session's share of the
    run's spending cap (see [Limits and budgets](#limits-and-budgets)), and left changes, they are
    exported, pass gate 1 and are carried to the next session; they are never checked or published
    unless a later session ends cleanly and exports its own patch.

  A session that runs out the cap ends the run "Gave up after 3 agent sessions", with nothing
  pushed. These end the run at once instead, whatever sessions are left: the issue closed, no
  checks, a failed clone, an export that failed, a patch under `.github/`, a check that could not
  run, a failed publish, a stop, a lost lease, and a spending limit that leaves no session room
  (the run's cap, the repo's monthly budget or a model with no price).

- **The network gate.** Each run gets its own `--internal` Docker network, which has no route out,
  and one gate container that also joins a per-run uplink network. The gate is the only way out:
  port 8080 forwards to the worker's model proxy, and port 3128 is a `CONNECT` proxy that opens port
  443 only, to the names in the repo's `allowed_hosts` (empty by default), and only when every
  address a name resolves to is public. It connects to the address it checked, not to the name. The
  list is a file the worker writes and the gate reads on each request; a missing or unreadable file
  is an empty list. A refused unlisted name goes to the redacted run log, never the timeline; a
  failure then adds the fixed note "A request to a host outside the allowlist was refused". A gate
  that cannot start fails the run before any agent does, and a gate that stops fails it without a
  repair session.
- **Container limits.** Agent, check, export and gate containers run with every capability dropped,
  `no-new-privileges`, a read-only root (writable and executable: the workspace and `/tmp`; writable: `/home/node`), 512
  processes, 4 GiB of memory with no extra swap and 2 CPUs.
- **The agent container.** `docker run --rm --interactive --user 1000:1000 --network <run network>` with the
  session checkout mounted at `/workspace` and the claim's control directory read-only at
  `/run/factory`. PID 1 is
  `agent-watchdog` ([Watchdog and alive counter](#watchdog-and-alive-counter)); under it runs
  `claude -p` with `--output-format stream-json`, `--max-turns`
  `AGENT_MAX_TURNS` (60), the tools `Read,Glob,Grep,Edit,Write,Bash` allowed, `WebFetch` and
  `WebSearch` disallowed, an empty MCP config and `--dangerously-skip-permissions`. Its
  environment is what the run's model session gave it (`ANTHROPIC_BASE_URL`, which the gate's
  variables override to point at the gate, the gate's `HTTPS_PROXY` and `NO_PROXY`, the run's stand-in credential, two switches that turn off telemetry and non-essential
  traffic, and `ANTHROPIC_MODEL` when `FACTORY_AGENT_MODEL` is set. The real model key never enters
  the container. The values reach docker through the CLI's environment; only the names are in the
  arguments. The
  prompt goes to `claude -p` on stdin (Linux caps one argument at 131,072 bytes); the watchdog
  passes its stdin on. It is the issue title (cut to 500 characters) and body (20,000) between `untrusted_issue`
  delimiters, after the first session the session's brief (see the session loop), and the comments
  ([Request changes](#request-changes)). A session is
  bounded by `AGENT_TIMEOUT_MS` (30 minutes), and in the container by the watchdog's hard limit,
  two minutes past it. `claude-stream-parser.ts` turns
  `Read`, `Glob` and `Grep` calls into `file_inspected` steps and `Edit` and `Write` into
  `edit_prepared`, with `payload.source = "agent_observed"`; any other tool use, `Bash` included, is
  not a step. A step message is at most `STEP_MESSAGE_MAX_LENGTH` (500) characters. The flags and
  the stream parser ran in four real runs on the real image, before the repair loop, the per-claim
  workspace and the branch name without a run id; the repair loop itself has not run for real (see
  [Manual acceptance](testing.md#manual-acceptance-headless-agent)).
- **Checks.** A check is a `{ name, command }` from `repos.checks`. The command runs as
  `sh -c <command>` in a new container from the same image, on the run's network, with only the
  gate's variables in its environment (no API key) and `CHECK_TIMEOUT_MS` (10 minutes), then one `check_ran` event with `payload.source = "worker"`.
  It runs in `checks/`, a fresh local clone of `base/` with the session's patch applied, never in
  `session/`, so nothing the agent left untracked or ignored can pass or fail a check.
  The image holds Node, git, pnpm and Claude Code and nothing else, and the container reaches only the
  repo's allowed hosts, so a check that needs more (dependencies included, unless the registry is
  allowed) fails like any other.
- **The patch and the two gates.** The export container runs
  `git add -A && git diff --cached --binary <base>` in the session checkout and prints the result
  as base64 (capped at `EXPORT_PATCH_MAX_BYTES`, 32 MiB). An empty patch (on a review run, also the reviewed tree) ends the session "The
  agent changed nothing". Gate 1 (`git.exportPatchPaths`) over-reports paths from the patch text
  and refuses on any `.github/` one, before any check runs; gate 2 (`git.changedPaths`) lists what
  the commit really changed, between the base commit and the commit, before the push. Both end the
  run with "The agent changed files under .github/"; gate 2 also ends it "The agent changed
  nothing" for a commit that changes no path. The App has no Workflows permission either.
- **Protected paths.** A repository may list files a run must not change, in
  `.github/factory-protected-paths`. Prepare reads it from the base commit (`git.readFileAtCommit`;
  a read that fails ends the run as a failed clone), and both gates refuse a listed path with "The
  agent changed a protected file". An entry ending `/` is a directory, any other one exact file.
- **Where host git runs.** The worker never runs git in a directory the agent or a check wrote to,
  because they can plant hooks and config in `.git`. `base/` and `publish/` are never mounted into
  a container, and `session/` and `checks/` are only cloned and patched before a container starts.
- **Git is hardened.** Every host git call runs with `core.hooksPath=/dev/null`,
  `core.fsmonitor=false`, an empty `credential.helper`, `GIT_CONFIG_GLOBAL=/dev/null` and no
  inherited `GIT_DIR`-style variables; the token header goes in through the environment, never
  argv; failures say the subcommand and the exit status, never git's output, which can carry the
  token header.
- **Publish and the branch.** One branch and one pull request per issue: `factory/issue-<n>`.
  Each publish attempt starts from nothing: it empties `publish/`, clones the default branch into
  it, cuts the branch at the base commit the checks ran against (the default branch may have
  moved since) and applies the patch. The tree that makes must equal the tested tree, or the run
  fails "Publishing to GitHub failed": a patch that makes another tree would publish code nobody
  tested. Then:
  1. Fetch the branch's tip from GitHub. A branch that is not there has no tip. A tip that no run
     of this ticket recorded in `runs.pushed_commits` (on a review run: the reviewed commit, or one
     pushed for the same review) is someone else's: the run ends "The branch
     has commits the factory didn't make", and nothing is pushed.
  2. Commit the tested tree with `git commit-tree`, as the App's bot identity, subject
     `<issue>: <title>` (72 characters at most). Its parents are the tip and the base commit, or
     the base commit alone for a new branch; a review run's commit has the tip alone. The branch's content is exactly the tested tree, the
     push fast-forwards, and the history of earlier runs stays. One case reuses the tip instead of
     making a commit: a tip this run itself recorded, whose tree is already the tested tree. An
     earlier push of this run landed and its answer never came back, so that commit is pushed
     again as it is.
  3. Gate 2 on the commit, then record it in `pushed_commits` under the fence. Look up the
     branch's pull request: a merged one fails the publish here, before the push, since a push
     onto a merged branch cannot be taken back (and recreates it if GitHub deleted it). Then push
     it (`git push origin <sha>:refs/heads/<branch>`). The commit is recorded first so a push that
     reached GitHub but not the worker is still known on the next attempt. Nothing here is forced,
     so a branch that moved in the meantime makes the push fail instead of losing a commit.
  4. Find the newest pull request whose head is the branch, in any state. None: open one. Open:
     replace its description. Closed: replace the description and reopen it; if GitHub refuses
     (HTTP 422, the branch was deleted), open a new one. One merged since the push fails the
     publish.
  5. Request the review.

  The whole of it is tried `PUBLISH_ATTEMPTS` (3) times, waiting `PUBLISH_BACKOFF_MS` (5 s, then
  20 s) between tries; the wait ends at once on a stop. A transient failure is tried again: the
  clone, the fetch, the commit, the push, the GitHub calls. A final one is not: a tree mismatch,
  foreign commits, a gate-2 refusal, a merged pull request on the branch, a stop or a lost lease end
  the run on the first try. Only the last try's failure reaches the timeline, as the fixed message.

- **Publish is fenced.** Each try renews the lease and checks the signal first
  (`clearToPublish`), and so does every write to GitHub: the push, each pull request write
  (open, update, reopen, and the open that follows a refused reopen) and the review request. A
  worker that lost its lease or was told to stop does not publish. A push that landed leaves its
  commit on the branch; the next try or the next run builds on it.
- **Failure messages.** The timeline carries only these (`entities/run-failures.ts`), and a check's
  `<name>` comes from the repo's own configuration. A conflict run also uses the review rows about a closed pull
  request, a protected file and an unusable diff. Seven of them end a session: the agent's limit
  and error, an empty export, leftover conflict markers, a check that failed or timed out, and a session that spent its share
  of the run's cap. They end the run only when no session is left, as "Gave up after 3 agent
  sessions". The rest end the run at once:

| Message                                                                                                         | When                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `No checks configured for this repo`                                                                            | the repo has no checks, before any work                                                                               |
| `Could not clone the repository`                                                                                | workspace, token, issue fetch, default branch, clone or branch cut failed                                             |
| `The agent hit its time or turn limit`                                                                          | the container ran out of time or turns                                                                                |
| `The agent stopped with an error`                                                                               | the container exited with an error, the agent threw, or the model session could not open                              |
| `Check "<name>" failed (exit <n>)`                                                                              | a check exited non-zero                                                                                               |
| `Check "<name>" timed out`                                                                                      | a check passed `CHECK_TIMEOUT_MS`                                                                                     |
| `Check "<name>" could not run`                                                                                  | a check's container could not start, or ended with no exit code                                                       |
| `The agent changed nothing`                                                                                     | the exported patch is empty (ends a session), or the commit changes no path (ends the run)                            |
| `The agent changed files under .github/`                                                                        | gate 1 or gate 2                                                                                                      |
| `The agent changed a protected file`                                                                            | gate 1 or gate 2, on a path listed in `.github/factory-protected-paths`                                               |
| `Publishing to GitHub failed`                                                                                   | the export failed, or the publish failed on every try (clone, tree check, commit, push, pull request, review request) |
| `Gave up after 3 agent sessions`                                                                                | the last session ended in a failure with none left, or the sweep found a run with none left                           |
| `The branch has commits the factory didn't make`                                                                | the branch's tip is not one a run of this ticket recorded                                                             |
| `The issue is closed on GitHub`                                                                                 | the issue was closed before the run started a session                                                                 |
| `The pull request has a requested-changes or conflict round. Close it to start over, or request changes on it.` | a run with no review found a round's commit on an open pull request                                                   |
| `The branch changed after the review. Request changes again.`                                                   | a review run's branch tip is not one it trusts, at prepare or publish                                                 |
| `The pull request is no longer open`                                                                            | a review run's pull request is closed, merged or gone                                                                 |
| `The pull request already changes a protected file`                                                             | the reviewed commit changes `.github/` or a protected path                                                            |
| `The pull request diff is too large or not plain text`                                                          | the reviewed diff could not be read                                                                                   |
| `The review is too long to pass to the agent`                                                                   | the review body and line comments pass 20,000 characters                                                              |
| `A conflict is in a binary, deleted or renamed file. Resolve it by hand.`                                       | a conflict run's merge has a conflict markers cannot show                                                             |
| `Conflict markers were left in the code`                                                                        | a marker of the run's merge is left in the tree (ends a session)                                                      |
| `The branch changed while conflicts were being resolved. Try again.`                                            | a conflict run's branch tip is not one it trusts, at publish                                                          |
| `The worker stopped before the run finished`                                                                    | why a session ended, when the lease sweep found its worker gone ([Lease and sweep](#lease-and-sweep))                 |
| `Stopped by the operator`                                                                                       | the worker was signalled ([Signals](#signals))                                                                        |
| `The run reached its $<cap> spending limit`                                                                     | the last session spent what was left of the run's cap; `<cap>` has two decimals                                       |
| `Too little of the run's $<cap> spending limit is left for another session`                                     | the reserve found less than a session needs (the cap may not be spent); `<cap>` has two decimals                      |
| `The repository's monthly budget is used up`                                                                    | the repo's budget could not fund a session, or the proxy refused a call the repo's budget limited                     |
| `The agent's model has no price, so its cost can't be counted`                                                  | the proxy refused a call to a model the price table does not list                                                     |
| `The session reached its share of the run's spending limit`                                                     | the proxy refused a call of a session that was not the last; it ends the session, not the run (it keeps the patch)    |

A passing check records `Check "<name>" passed`.

- **Errors go to the log.** Every step that fails passes its error to `reportError`, which
  writes it to the redacted run log and the logger, never to the timeline.
- **The run log.** `<FACTORY_WORKSPACES_DIR>/<instance id>/run-<id>/run.log`, mode 0600 in a 0700 directory. It
  records the agent's stream lines, container stderr (prefixed `[stderr] `) and the errors above.
  Every line goes through `redact` (`entities/redaction.ts`) first: the known secrets, the
  installation tokens as they are minted, the run's stand-in credential once its session opens, and
  the patterns `sk-ant-…`, `gh[pousr]_…` and `github_pat_…` become `[REDACTED]`. The log is best effort: an I/O error is swallowed and the run
  goes on.
- **Outcome.** The run ends at `review`, not `done`. The ticket reaches Done or Failed when
  `pull_request.closed` arrives (see [The outcome](#github-intake)).

### Closed tickets

`issues.closed` and `issues.reopened` go to `issue-state-manager`, which needs a connected repo and no sender check, since neither can start a run. `tickets.issue_closed` records the close whatever the stage. `ticket-repository.updateOneIssueClosed` sets it and moves `failed` to `closed` (or back on reopen) in one `UPDATE`; `updateOne` turns any move to `failed` into `closed` while the flag is set, and `timeline-manager` then records `ticket_closed`. A run that finds its issue closed sets the flag before it fails. Retry and a relabel lock the ticket row, so a close racing them waits and sees the queued stage. A closed ticket is left off the ticket list, cannot be retried and ignores a Request changes review; a merged pull request still moves it to Done.

### Retry from the dashboard

A ticket that is `failed` and whose latest run was the headless agent's can be tried again from the
board card or the ticket page. `isTicketRetryable` (`ticket-retry-manager`) is the one rule, and
`board-manager` stamps it on each card and timeline as `retryable`, so the button shows only then.
The relabel above does the same thing without the button, and so does the Telegram bot's
"Try again" (see [Retry from Telegram](#retry-from-telegram)).

`POST /api/tickets/:ticketId/retry` takes no body and answers 202 `{ runId }`.
`ticket-retry-manager.retryFailedTicket` decides in one transaction, in this order, and the first
refusal wins:

| Refusal             | Status | Message                                                     |
| ------------------- | ------ | ----------------------------------------------------------- |
| unknown ticket      | 404    | Ticket <id> not found                                       |
| `not_failed`        | 409    | Only a failed ticket can be retried                         |
| `not_retryable`     | 409    | This ticket's last run cannot be retried from the dashboard |
| `repo_disconnected` | 409    | The repo is not connected                                   |
| `daily_limit`       | 429    | The repo reached its daily run limit                        |
| `run_active`        | 409    | A run is already active                                     |

A retry queues a new run reserved for `claude-headless`, with its own session count and the latest
run's review if it had one ([Request changes](#request-changes)), writes
`run_queued` "Run queued again from the dashboard" (actor `dashboard`, not simulated) and puts the
ticket back to `queued`. `retryFailedTicket` takes the `source` of the request, `dashboard` (the
route) or `telegram`, and the source picks the actor and the message ("Run queued again from
Telegram", actor `telegram`); the rules and the refusals are the same for both. A second click that lands after the first commits finds the ticket
`queued` and gets `not_failed`; one that races it is stopped by `runs_one_active_per_ticket`
(`run_active`). The new run publishes onto the ticket's own branch and pull request
(see "Publish and the branch" in [The headless agent](#the-headless-agent)): a merge commit on
the tip, the closed pull request reopened, and the earlier history kept. A refusal is a 4xx with the code `invalid_request`
(`RetryRefusedError`), and the button shows the message under itself and changes nothing else.

### Close from the dashboard

A failed ticket can be closed by hand from the board card or the ticket page, with one reason from a
fixed list (`solved_elsewhere`, `not_needed`, `duplicate`, `not_suitable`; `CloseReasonSchema` in
`packages/contracts`). `isTicketClosable` (`ticket-close-manager`) is the one rule, and
`board-manager` stamps it as `closable`. A running ticket is stopped first.

`POST /api/tickets/:ticketId/close` takes `{ reason }` and answers 202 `{ ticketId }`; a missing or
unknown reason is a 400, an unknown ticket a 404 and a ticket that is not failed a 409.
`ticket-close-manager.closeFailedTicket` moves the stage with one `UPDATE … WHERE stage = 'failed'`,
never a read then a write, so Close and Try again at the same moment have one winner (Try again
locks the row, and a Close that waits on it matches nothing). Only the winner writes
`ticket_closed`: actor `dashboard`, not simulated, the reason's fixed text, payload
`{ source, reason }`. The GitHub issue, branch and pull request are untouched.

The two closes are told apart by `tickets.issue_closed`: a button close leaves it false, so
reopening the issue (`updateOneIssueClosed`) does not move the ticket, while a close that came from
the issue (flag true) is undone by a reopen. A new `factory` label queues a closed ticket either way.

### Stop from the dashboard

A ticket whose latest run is `claude-headless`'s and `queued` or `running` can be stopped from the
board card or the ticket page, after a confirmation. `isRunStoppable` (`ticket-stop-manager`) is the
one rule, and `board-manager` stamps it on each card and timeline as `stoppable`. Resume is not
part of it: a stopped ticket is a failed one, and "Try again" queues a new run.

`POST /api/tickets/:ticketId/stop` takes no body and answers 202 `{ runId }`.
`ticket-stop-manager.stopTicketRun` does everything in one transaction: it reads the latest run and
locks its row (`FOR UPDATE`, before the ticket and repo rows, as the lease sweep does), checks the
status again under the lock, and for a running run calls `budgetManager.settleExpiredSession`
before the status changes, which charges the whole open reservation. Then `runManager.failActive`
sets `failed` and `finished_at` where the status is still `queued` or `running`, a running run
records `agent_session_ended`, and `run_finished` "Stopped from the dashboard" (actor `dashboard`)
moves the ticket to `failed`. Anything else, including a run that finished first, is a 409
(`StopRefusedError`) that writes nothing, so a second Stop adds no event.

No worker change: the owner's next heartbeat matches no row, `onLost` aborts the run's signal, the
container is killed, and `clearToPublish` refuses to publish without the lease. A push already in
flight may still complete.

## Lease and sweep

A headless run belongs to the worker that claimed it only while it keeps proving it is alive.

- **The lease.** `runs.heartbeat_at` is stamped at claim. A heartbeat renews it every
  `RUN_HEARTBEAT_INTERVAL_MS` (30 s) with one fenced `UPDATE` that uses `clock_timestamp()` and a
  `RUN_RENEW_QUERY_TIMEOUT_MS` (10 s) query timeout. The lease is `RUN_LEASE_MS` (120 s), four
  missed beats.
- **Fenced writes.** After the claim, every run write is
  `WHERE id = ? AND status = 'running' AND worker_id = ?`: `renewLease`, `recordWorkspace`,
  `recordBranch`, `recordPullRequest`, `finishFenced`, `incrementSessionsFenced`,
  `appendPushedCommit`, the three usage writes (`recordAgentStart`, `recordUsage`,
  `recordFinalUsage`) and the three budget writes (`snapshotRunCap`, `recordReservation`,
  `recordCharge`), all through one `updateOwned` helper in `run-fenced-update.ts` except that
  `recordCharge` also needs an open reservation, so it is its own query. A run's
  session events are fenced too: `confirmLease` and the event are written in one transaction, so a
  worker whose run the sweep requeued cannot add to its timeline. No row means the lease is lost: the
  write returns null, and the worker stops without recording anything, because whoever took the run
  away already did. A database error is never read as a lost lease; a renewal that throws or times
  out is logged and retried on the next beat.
- **The sweep.** `sweepExpiredRuns` (`run-lease-manager.ts`) runs once when a headless worker
  starts and then every `RUN_LEASE_SWEEP_INTERVAL_MS` (60 s), never stacking. In one transaction it
  selects `running` runs of `claude-headless` whose `heartbeat_at` is older than the lease
  (`FOR UPDATE SKIP LOCKED`, so two sweepers never take the same run) and ends each one in
  `run-lease-expiry.ts`. A run with sessions left (`sessions_started` below 3) is **queued
  again**: `status = 'queued'`, `worker_id`, `heartbeat_at` and `claimed_at` cleared, and
  `usage_incomplete` set when its agent had started and its usage was never finalised. The events
  are `agent_session_ended`, "Agent session N ended: The worker stopped before the run finished",
  then `run_requeued`, "The worker stopped; the run was queued again", and the ticket goes back
  to `queued`. Any worker then claims it as a new claim: `claim_count` and `sessions_started` go
  up, `claim-<n+1>/` is prepared, and the first brief is a "restart". A run with none left is
  set `failed` with `agent_session_ended` and `run_finished` "Gave up after 3 agent sessions", the
  ticket `failed`. The actor is the sweeping worker. Only `claude-headless` runs are swept, so
  simulated and external `claude-code` runs never are, and a null `heartbeat_at` never expires.
  Before either, `endExpiredRun` settles the dead session's reservation
  (`budgetManager.settleExpiredSession`): the one write to a running run that is not fenced on the
  worker, because the owner is gone. It charges the whole reservation to the run and to its
  repo's month, since what the session really spent is unknown, and it must come first because it
  only matches a run that is still `running`. A run that already ended with a reservation open is
  not swept, so it is not charged here (see [Limits and budgets](#limits-and-budgets)).
- **Why a restart is safe.** The next claim finds nothing of the last one: it has its own
  `claim-<n>/` directories, and a branch that the dead worker already pushed to is recognised by
  `runs.pushed_commits`, which is written before every push and never shortened. The abandoned
  claim's containers are the janitor's ([Labels and the janitor](#labels-and-the-janitor)). A
  worker claims one run at a time, so the run it lost is finished with before it claims again,
  even if it claims the same one.
- **Lock order.** The sweep takes the run row, then the ticket row, and so does every fenced
  write that carries an event. `recordStep` writes in its own transaction and never beside a run
  write, so a step cannot deadlock with the sweep; after a sweep a step is cosmetic. A reserve and
  a settle take the run row, then the repo row, and write no event, and the sweep's charge takes
  them in the same order, so none of them waits on the other the wrong way round.
- **A worker that was only slow.** If it wakes up after the sweep, its next fenced write returns
  null, the heartbeat's `onLost` aborts the run's signal, and the container is killed.
- **One run per worker.** A headless worker works one run at a time; start more workers for more
  runs. A worker sweeps other workers' runs on its timer even while it is busy.

### Signals

The first SIGINT or SIGTERM aborts the run's signal. The container in flight (agent, check or export)
is killed with `docker kill`, the run fails "Stopped by the operator" (that message wins over any
other failure once the signal is aborted), and the worker exits. The second signal rule is in
[In flight](#intake-claim-run).

### Retention

`removeOlderThan({ days: WORKSPACE_RETENTION_DAYS })` (7) runs once when a headless worker starts,
not on a timer. It removes whole `run-<id>` directories, log included, whose modification time is
older than that, never following symlinks. It looks only in this instance's folder.
`<instance id>` is a hash of the database name and the hostname, because run ids are unique only
inside one database; a run's first claim also removes any `run-<id>` already there, left by an
earlier database of the same name. Folders of another database or an old hostname, and `run-<id>`
folders from before the instance folder, stay on disk until deleted by hand. `runs.log_path` is not cleared, so a ticket page whose
log was removed still offers "View log", which then answers 404.

## Merge conflicts on open pull requests

The factory never merges a pull request, so one it opened can fall behind `master` and start to
conflict. The dashboard shows it: a ticket in Review whose open pull request conflicts with the
default branch carries a **Merge conflicts** badge on its card, its table row and its ticket
page, and the card's status line reads "The pull request has merge conflicts". The check only
shows the fact: it queues nothing. Resolving is asked for ([Resolve conflicts](#resolve-conflicts)).

- **Who looks.** Only a headless worker. Its maintenance timer (`worker/headless-maintenance.ts`)
  runs `refreshMergeConflicts` every `RUN_LEASE_SWEEP_INTERVAL_MS` (60 s) and once at start, so
  the badge can lag the real state by about a minute. The check has its own non-overlapping
  slot, apart from the lease sweep's: a GitHub call that hangs holds up the next conflict check
  and nothing else, and `stop()` waits for one in flight. The simulated worker and external
  `claude-code` sessions never check.
- **What it asks.** `merge-conflict-manager` takes the tickets in `review` and the latest run of
  each. A ticket with no pull request number, or in a repo that is disconnected or has no
  installation, is skipped. It mints one installation token per repo for the whole pass, then
  asks `fetchPullRequestMergeStatus` (`GET /pulls/<n>`) once per ticket, one at a time. The
  adapter folds GitHub's answer into four values: `conflicting` (`mergeable: false`),
  `mergeable`, `unknown` (`mergeable: null`, which GitHub reports while it has not worked it out
  yet) and `closed`. Only `conflicting` and `mergeable` change anything; the other two leave the
  flag as it was and the next pass asks again. "Behind but clean" counts as `mergeable`.
- **One writer per flip.** The flag and its event are written in one transaction.
  `ticketManager.updateOneMergeConflicts` is a conditional `UPDATE`, and only the caller whose
  update changed a row calls `timelineManager.recordEvent`. Two workers that see the same change
  therefore write one event, and a pass that finds nothing new writes nothing. The events are
  `pull_request_conflicted` ("The pull request has merge conflicts") and
  `pull_request_conflicts_cleared` ("The pull request no longer has merge conflicts"), with the
  run id and `{ pullRequestNumber }` as payload. Both messages are fixed.
- **When the flag ends.** Besides the check clearing it, any write that moves the ticket to a
  stage clears it (`ticket-repository.updateOne`), so a merged, closed or retried ticket never
  keeps a badge. A guarded move that does not happen keeps the flag.
- **Failures.** A token that cannot be minted is logged once and its repo skipped for the pass. A
  failing ticket is logged with its id and the pass goes on. None of the error text reaches the
  timeline ([rule](../../CLAUDE.md#critical-rules)); it goes to the worker's log.

## Usage monitoring

A headless run's token use and cost are measured where the calls pass, not reported by the agent.
The worker runs one metering proxy, the agent's container talks to it with a stand-in credential,
and the totals are saved on the run while it works. The same proxy enforces the spending limits:
each session gets an allowance and the proxy refuses calls once it is spent (see
[Limits and budgets](#limits-and-budgets)). The key's own spend limit is still the last line.

### The model proxy

`adapters/model/` (`createModelProxy`) is one `node:http` server per worker process. The
worker starts it before it claims anything and stops it after the last run's final usage is saved
(`runHeadlessWorker`: proxy start, then the mount check, then maintenance, then the claim loop,
then proxy stop). A proxy that cannot start fails the worker with a fixed message, "The model proxy
could not start; check `FACTORY_MODEL_PROXY_BIND_HOST` and `FACTORY_MODEL_PROXY_CONNECT_HOST`",
and claims nothing. The proxy is stopped on every way out once it has started. When an error
already ends the worker, a stop that also fails is logged ("model proxy did not stop", with its
code) and the first error is the one the worker fails with; after a clean exit a stop failure is
the worker's error.

- **The credential stays here.** The worker holds exactly one of `FACTORY_ANTHROPIC_API_KEY` and
  `FACTORY_OPENROUTER_API_KEY`; both set, or neither, is a startup error that names the variables
  and quotes no value. A bare `OPENROUTER_API_KEY` is never read, because it may be exported for
  another tool. An Anthropic key is sent as `x-api-key` to `https://api.anthropic.com`; an
  OpenRouter key as `Authorization: Bearer` to `https://openrouter.ai/api`. The upstream follows
  the credential, so a key is never sent to the other provider. The real key lives only in the
  proxy and in the worker's redaction list.
- **A stand-in per run.** `openSession` makes 32 random bytes (base64url) for the run. The
  container's environment is `ANTHROPIC_BASE_URL` (the proxy), the stand-in (as `ANTHROPIC_API_KEY`
  for an Anthropic key; as `ANTHROPIC_AUTH_TOKEN` with `ANTHROPIC_API_KEY` blank for OpenRouter's)
  and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, `DISABLE_TELEMETRY=1`. The proxy compares what
  a request presents against every open stand-in with `timingSafeEqual`, then swaps in the real
  credential. Headers other than the credential are forwarded (`anthropic-*` included), hop-by-hop
  ones are dropped, and `accept-encoding` is forced to `identity` so the meter reads plain bytes.
  `cookie`, `forwarded`, `via`, `x-real-ip` and every `x-forwarded-*` are dropped on the way up;
  `set-cookie` and `anthropic-organization-id` on the way back. Status, body, `retry-after` and
  `request-id` pass unchanged, a 429, a 529 or an error event in a stream included.
- **An allowlist, matched exactly as sent.** `POST /v1/messages` is metered and
  `POST /v1/messages/count_tokens` is forwarded but not. Anything else is refused 403, before the
  credential is looked at. Other refusals are 401 (no open stand-in), 413 (a request body over
  10 MiB, nothing sent upstream), 502 (upstream unreachable) and 504 (no reply headers within
  `UPSTREAM_TIMEOUT_MS`, 600 s). Once a reply has started, a silence that long between chunks cuts
  it short instead; the limit is on silence, not on the length of a healthy stream. Every refusal
  body is fixed text.
- **Where it listens.** One non-wildcard host, `FACTORY_MODEL_PROXY_BIND_HOST` (default
  `127.0.0.1`), on an ephemeral port. A wildcard (`0.0.0.0`, `::`, empty, or any spelling that
  means it) is refused at configuration and again after the bind, against the address the server
  really got. Bound to every interface the proxy would be open to the network, with the stand-in as
  its only guard. Only the gate reaches it, at `FACTORY_MODEL_PROXY_CONNECT_HOST` (default
  `host.docker.internal`, which the gate's `--add-host ...:host-gateway` resolves).
- **The files.** `model-proxy.ts` is the server and `openSession` / `closeSession`;
  `proxy-handle.ts` is a request once its stand-in is known: the allowance check, the body policy,
  then the forward; `proxy-sessions.ts` is the table of open sessions with each one's usage,
  allowance and refusal; `proxy-allowance.ts` is the one rule for a spent allowance;
  `proxy-body-policy.ts` is what a metered request body may ask for; `proxy-env.ts` builds the
  container's environment; `proxy-replies.ts` holds the fixed refusal bodies. The allowance and
  the body policy are in [Limits and budgets](#limits-and-budgets).
- **What the meter counts** (`usage-meter.ts`, over SSE or a plain JSON reply): input, output,
  cache-write (5-minute and 1-hour kinds apart; cache writes the split does not cover are priced as
  1-hour), and cache-read tokens, `modelCalls`, `unknownCalls` and the `models` seen. A 2xx reply
  it cannot read (corrupt, a token count that is not a non-negative integer, a body it cannot
  decode) is one unknown call, never zeros. A non-2xx upstream answer is not a call. Cost comes only from
  `entities/model-prices.ts`: model ids are normalised (an `anthropic/` prefix, a `[1m]` suffix,
  dots to hyphens, a trailing `-YYYYMMDD`), matched exactly, and Haiku 5.5 has a tier above 100,000
  prompt tokens. A model with no entry makes the run's cost null for good: a sum with a hole in it
  is not a lower bound. Prompts and responses are neither stored nor logged; the proxy logs fixed
  messages with a status, a reason or an error code.

### The model-access seam

`ModelAccessPort` (`entities/run-ports.ts`, implemented by `adapters/model/model-access-adapter.ts`) is
how a manager reaches the proxy. `open({ runId, allowance, onUsage, onCall })` is synchronous
and returns the container's `env` (plus `ANTHROPIC_MODEL` when `FACTORY_AGENT_MODEL` is set),
`billing` and `secrets: [standIn]`; `allowance` is required, so no session can open without one.
`close({ runId })` returns a `SessionClosed`: the run's final totals and `refusal`, the first
reason the proxy refused a call (`allowance_spent`, `unpriced_model`) or null. `ModelAccessHost`
(`start`, `stop`) is the worker's own and no manager sees it.

`onUsage` gets the running totals after each call. `onCall` then gets that call on its own, with its
times, model, tokens and cost, and is how the claim's trace records a model call (see [The proxy hands
calls over after metering](#the-proxy-hands-calls-over-after-metering)).

`runAgentPhase` (`managers/github/run-pipeline/agent-phase.ts`) is the only caller, once per
agent session and in this order:

1. **Reserve** the session's allowance ([Limits and budgets](#limits-and-budgets)). A lost lease
   returns null; a refused reserve returns a budget stop, and nothing below runs.
2. **Open** the session, with the reservation as its allowance. If that throws, log it and end the
   agent session with the agent-error message; there is nothing to close.
3. Register the stand-in with the run log's redaction.
4. **Record the start** (`recordAgentStart`). The run's first session zeroes the usage counters;
   a later one keeps the totals the earlier sessions left, and this session's usage is added to
   them. Both set `billing`, set `agent_started_at` once and clear `usage_final_at`. A null (lease
   lost) or a throw closes the session; null returns from the phase and the agent never runs.
5. **Run the agent.** An agent that throws becomes the agent-error outcome.
6. **Close** the session, **drain** the saver, then **write the final usage**
   (`recordFinalUsage`); a stop for budget is read from what the close returned. The reserve in
   step 1 is **settled** in one outer `finally`, so every path after a reserve settles once.

The usage saver (`usage-saver.ts`) turns the proxy's per-call callbacks into at most one save in
flight: offers made while one runs collapse into the newest, and `drain` waits. Draining before the
final write means a late live save cannot overwrite the final totals. Writes are absolute totals,
never additions, so a retried write counts nothing twice. With more than one session an absolute
total is the earlier sessions' sum, read back from the start write, plus this session's
(`addModelUsage`), so the columns on the run are always its total; a model with no price on either
side keeps the cost null.

`closeSession` takes the stand-in out of the proxy's table first, so nothing new authenticates,
and only then waits for the requests already in flight; it returns the totals once the last one
has been metered, and `onUsage` never fires after it resolves. A close that throws, or a final
save that throws, is logged and the run goes on: the live totals already saved stay, and with no
`usage_final_at` the run reads as a lower bound. A close that throws also leaves no
`SessionClosed`, so that session is charged its whole reservation and cannot be stopped for budget
(nothing says whether the proxy refused a call); a final save that throws still has the close's
totals, so the charge is the real one. A null from the final save (lease lost) is not
treated as an abort: the next fenced write of the pipeline finds out, and nothing unfenced is
written. Usage errors never change a run's outcome and never reach the timeline.

**Usage survives a dead worker.** Because the totals are saved as the calls happen, a killed worker
leaves the last saved totals on the run, with `usage_final_at` null: the run shows as "at least".
Nothing is lost except the calls after the last save. When the sweep queues such a run again, it
sets `usage_incomplete`, because the next session clears `usage_final_at` and would otherwise make
the lost calls look final; the run stays "at least" from then on.

### Watchdog and alive counter

A worker that dies cannot kill its agent, so the agent does it itself.
`docker/agent-watchdog.sh` is PID 1 of the agent container and runs `claude -p` as its child. It is
a POSIX `sh` script copied into the image, called as
`agent-watchdog <stale_seconds> <hard_limit_seconds> <alive_file> -- <command...>`.

- **The counter.** `adapters/alive-writer.ts` writes an increasing integer to `alive` in the run's
  control directory every `ALIVE_INTERVAL_MS` (5 s). The first value is written before the
  container starts; each later one is a temporary file renamed over `alive`, mode 0644. The
  directory (`<run>/claim-<n>/control`, mode 0755, beside `session/`, never inside the checkout) is mounted
  read-only at `/run/factory`, so the agent can neither stop nor forge it. The headless agent
  adapter starts the writer before `runContainer` and stops it in a `finally`. A failed tick is
  skipped; the first failure is written to the run log once, with an error code and no path.
- **The rule.** Every second the watchdog reads the counter. A changed value resets the clock;
  after `WATCHDOG_STALE_SECONDS` (60) of no change it sends TERM to the command, waits 5 s, then
  sends KILL, and exits 137. An empty or failed read is no information: it neither resets the clock
  nor counts as a new value (a read can fail for a moment right after a rename on a shared
  mount). The same exit follows a hard limit of `AGENT_TIMEOUT_MS` plus
  `WATCHDOG_HARD_LIMIT_MARGIN_MS` (2 minutes), so a wedged `claude` also ends. Otherwise the
  watchdog exits with the command's own code (2 for bad arguments). A TERM, INT or HUP sent to the
  watchdog is passed on to the command.
- **The mount must be real.** The control directory lives under `FACTORY_WORKSPACES_DIR`, so that
  directory has to be a path the Docker VM can mount, writable. A path it cannot see shows up as an
  empty directory inside the VM, no counter ever appears, and the watchdog ends every agent after
  60 s. Under Colima this is set by the VM's `mounts`.
- **The worker checks the mount before it claims.** Right after the proxy starts, and before the
  start-up cleanup and the first claim, `MountCheckPort` (`adapters/docker/mount-check-adapter.ts`) writes
  a sentinel file into a fresh `mount-check-<token>/` under `FACTORY_WORKSPACES_DIR` and runs one
  throwaway container of the agent image: `--rm`, `--pull never`, `--network none`, the agent's
  user, the entrypoint replaced by `test -s`, and the directory mounted read-only at the control
  mount by the same builder the agent's run uses (`mountArguments` in `adapters/docker/docker-arguments.ts`). It
  has a 60 s timeout and carries the managed labels with no run id. The directory is removed in a
  `finally`. Any failure (the sentinel is not visible, the image is missing, docker is not there,
  the timeout) stops the worker before it claims anything, with the fixed message "The Docker VM
  cannot see the workspaces directory, or the agent image is missing. See
  docs/agent_docs/testing.md (Docker mounts)." Only the error code is logged ("mount check failed"),
  never docker's text. See [Docker mounts](testing.md#docker-mounts).

### Labels and the janitor

Every container the worker starts, agent and sandbox alike, carries four labels
(`entities/container-labels.ts`): `agent-factory.managed=1`, `agent-factory.instance`,
`agent-factory.run-id` and `agent-factory.worker-id`. The **instance id** (`instanceIdOf` in
`worker-runtime.ts`) is the first 12 hex characters of `sha256("<database name>@<hostname>")`. It
never hashes the database URL, which holds the password. Two factories on one machine have
different instance ids, so neither cleans up after the other.

`ContainerJanitorPort` (`adapters/docker/docker-janitor-adapter.ts`) has two calls. `listManaged` is
always `docker ps -a` filtered by this instance's label, and a container whose labels do not parse
is still listed, with a null run id or worker id. `remove` is `docker rm -f` for names that match
the docker name pattern. It also refuses, before docker runs, any name that does not start with
one of the prefixes the worker gives its own containers (`CONTAINER_NAME_PREFIXES`: `agent-factory-`
plus `agent-`, `check-`, `export-` or `mount-check-`), with the fixed code
`UNMANAGED_CONTAINER_NAME`: a label is something any container can carry, so a name like
`agent-factory-postgres-1` is never removed. It logs counts and error codes, never names or error
text. The mount check's container has no run id, so one left behind is an orphan the next
cleanup removes.

`runLeaseManager.selectOrphanContainers` decides which listed containers nobody is working for. A
container is kept only if its run exists, is `running`, is not stale, and is held by the worker
named on the container's label: a run the sweep queued again and another worker claimed no longer
belongs to the worker that started the container. Staleness
is judged by Postgres, in `runManager.findManyLivenessByIds` (`heartbeat_at` older than the lease by
`clock_timestamp()`; a null heartbeat is not stale), not by the worker's own clock, because a
Docker VM's clock can drift. At a worker's start a container labelled with that worker's own id is
an orphan too, since the process that started it is gone. A null or unknown run id is an orphan. It
is one read and writes nothing.

`worker/headless-maintenance.ts` and `orphan-cleanup.ts` run it: once at start, and after any sweep
that ended at least one run, requeued or failed. The start-up cleanup finishes before the first claim
(`runHeadlessWorker` awaits `maintenance.ready`), so it cannot meet a container the worker's new
run just started. The cleanup never throws, so a janitor that cannot reach docker cannot hold up
the lease sweep.

### Usage on the API and the board

- **Where it is stored.** Nullable columns on `runs`, written only through the three fenced writes
  above ([database.md](database.md#usage-on-runs)). `run-row.ts` gives a `Run` a `usage` only when
  `agent_started_at` and `billing` are set; a run whose agent never started has none.
- **One state, one function.** `usageStateOf` (`entities/model-usage.ts`) gives `live`, `exact` or
  `at_least` from the run's status, `usage_incomplete`, `usage_final_at` and `unknown_calls`
  (`usage_incomplete` first). The board mediator uses it for each run; the board's SQL aggregate
  mirrors it for `atLeast` (`AT_LEAST_SQL`), so a card and a row of the Runs table cannot
  disagree. `live` (`LIVE_SQL`) is read on its own: some run is running without a final write, so a
  running run with incomplete usage is both `atLeast` and `live`.
- **The board costs one more query, not one per ticket.** `sumUsageByTicketIds`
  (`managers/run-manager-usage.ts`, re-exported by `run-manager.ts`; split out to keep both under
  the line limit) is one `GROUP BY ticket_id` statement for every ticket on the page, joined in
  memory like the other board reads. It sums the five token kinds, returns the cost as null when
  any run's cost is unknown, and reports `atLeast`, `live` and `costUnknown` as `bool_or`s over
  the runs. A test pins the query count for 1 and for 20 tickets as equal.
- **The contract.** `packages/contracts/src/usage.ts`: `RunUsage` (one run, with its `state`)
  and `UsageTotal` (a ticket). A card has `usageTotal` and `currentRun.usage`. The timeline has the
  same plus `runs`, every run newest first (`runManager.findManyByTicketId`).
- **The dashboard.** `shared/UsageLine.tsx` renders a `UsageTotal` as one line, for example
  `≥ 12K tokens · ≥ $0.42 · running`: the `≥` for `atLeast` (on the tokens, and on the cost when
  it is known), "cost unknown" for `costUnknown`, "running" for `live`, each read on its own. It sits on the board card, in the table's Usage
  column and in the timeline header. `features/timeline/RunList.tsx` is the Runs table on
  the timeline, one row per run (`RunRow.tsx`): tokens by kind, calls (with the unknown ones),
  the models, cost, billing and state, or "No usage yet" for a run that never started the
  agent. Its State column says `running`, `at least` or `exact`.

### Deferred

- **The model pin is advisory.** `FACTORY_AGENT_MODEL` becomes `ANTHROPIC_MODEL`; Claude Code may
  still send a Haiku request for background work. The Models column of the Runs table shows
  what was really called.
- **Spending limits are bounded estimates.** The limits count the factory's own price table, not the
  provider's bill, and have gaps of their own: see
  [Known limits of the budgets](#known-limits-of-the-budgets). The key's own spend limit stays the
  last line.
- **What the gate does not stop.** An allowed host is allowed for everything it serves: a registry
  that accepts uploads can receive data. A name that fails to resolve is a 502 to the agent and is
  not logged. A crashed worker leaves its hosts directory under `.gates/`.
- **Subscription (OAuth token) mode is not built.** `runs.billing` allows `subscription` and the
  contract carries it, so the mode can return without a migration, but nothing writes it: every run
  records `api_key`, OpenRouter's included.
- **OpenRouter's own reported cost is not used.** A model with no price-table entry has an unknown
  cost, even though the provider's reply may state one.

## Limits and budgets

A run has a spending cap and a repo a monthly budget, both enforced by the worker's proxy. Nothing
is unlimited: a repo that set neither gets `DEFAULT_RUN_CAP` ($2) and
`DEFAULT_MONTHLY_BUDGET` ($25) from `entities/budget.ts`, and a stored null means the default,
so changing a constant moves every repo that never set one. `pnpm repo:configure --run-cap` and
`--monthly-budget` set them. The columns are in [database.md](database.md#budgets-on-repos-and-runs).

Amounts are bare numbers in the row's `currency` (only `USD` is supported), the repo's, copied to
a run with its cap. The price table is in `PRICE_CURRENCY`, and the reserve throws if the run, the
repo and the table disagree (`assertSameCurrency`), so a second currency cannot be summed silently
as the first. The fixed stop messages, and the defaults above, are still written in dollars.

**The repo's counters are the enforced figure, not a sum over `runs`.** `repos.budget_spent`
and `budget_reserved` change in the same statement that decides a reservation, so two workers
cannot both take the last dollar. `runs.cost` is a measurement that can be a lower bound or
null, so a budget is never checked against it; a run's cap is checked against
`runs.budget_charged`, the sum of its settled charges.

### One session's path

`runAgentPhase` puts a reserve before each agent session and a settle after it. In between the
proxy enforces the allowance in memory and never calls the database.

1. **Reserve** (`budget-manager.reserveSession`, one transaction, the run row locked first and the
   repo row second).
   - The run's cap is snapshotted at its first reservation (`runs.run_cap`), so changing the
     repo's cap does not move a run that has begun; a "Try again" run takes the current one.
   - The session's share (`sessionShare`) is what the cap has left divided by the sessions left
     (the run's `MAX_AGENT_SESSIONS` minus this one, plus one), and at least
     `MIN_SESSION_RESERVATION` ($0.25). With under $0.25 left, there is no session
     (`run_cap_used`).
   - The repo takes the share in one statement (`reserveBudget`): it locks the repo row, cuts the
     share down to what the month has left (the budget minus spent minus reserved) and refuses
     under $0.25 (`repo_budget_used`). A new UTC month (`YYYY-MM`, from the database's clock) resets
     both counters in that same statement, so the first reserve of a month is the rollover and
     nothing runs on a timer.
   - The run then records the reservation, its month and which limit sized it (`limitedBy`:
     `repo_budget` when the repo gave less than the share, otherwise `run_cap`). Both writes are
     one transaction, so the repo's `budget_reserved` and its runs' open reservations agree. A
     lost lease rolls the repo's counters back (`lease_lost`). A run with a reservation already
     open is a bug and throws.
2. **Allowance.** `open` takes the reservation as `allowance`. The proxy marks the session spent
   once its metered cost reaches the allowance, or once a call's usage or cost could not be read
   (`isAllowanceSpent`: the proxy cannot tell how much is left). Spent stays spent. The next call
   of a spent session gets 403 `allowance_spent` before anything is forwarded. A metered request
   to a model with no price gets 403 `unpriced_model`, since its cost could not be counted. Both
   are 403 because Claude Code does not retry a 403. The proxy keeps the first refusal for `close`.
   The same policy lowers each call's `max_tokens` to the least of what it asked,
   `MAX_OUTPUT_TOKENS_PER_CALL` (32,000) and what the session's remaining allowance pays for in
   output at the model's dearest output rate (`maxOutputPricePerToken`), and refits a
   `thinking.budget_tokens` that no longer fits under it. A call the remainder cannot pay a useful
   reply for (under 2,048 output tokens, or under its own ask when that is smaller) is refused as
   `allowance_spent`. A body that names no model, no numeric `max_tokens`, or is not JSON gets a
   400 from the proxy, and is not a budget refusal: the fence cannot bound what it cannot read.
3. **Settle** (`settleForSession`, in a `finally`, so it runs once on every path after a reserve).
   One transaction charges the run (`recordCharge`: adds to `budget_charged`, clears the open
   reservation) and then releases the repo (`releaseBudget`: spent goes up by the charge, reserved
   down by the reservation, only if the month is still the reservation's). The charge
   (`sessionCharge`) is the metered cost when every call was read and priced, the larger of the
   reservation and the cost when a call was unknown, and the whole reservation when the session's
   usage is not known (the close failed, or the cost is null). A settle that throws is tried 3
   times, 500 ms apart; a lease lost (nothing written) is not tried again, because the sweep
   charges that reservation.
4. **Stop.** A session stops for budget only when the proxy refused one of its calls
   (`budgetStopOf`), and that outranks what the agent reported: an agent cut off from the model
   exits with an error that is not its own. An operator's stop outranks it.

   | Where                                                        | Message                         | Ends        |
   | ------------------------------------------------------------ | ------------------------------- | ----------- |
   | the reserve found the run's cap used (`run_cap_used`)        | too little of the limit is left | the run     |
   | the reserve found the repo's month used (`repo_budget_used`) | the monthly budget is used up   | the run     |
   | a call to a model with no price                              | the model has no price          | the run     |
   | a refused call, the reservation sized by the repo            | the monthly budget is used up   | the run     |
   | a refused call, a session before the last                    | the session's share is reached  | the session |
   | a refused call, the last session                             | the run's spending limit        | the run     |

   A run ended this way pushes nothing and its patch is dropped. A session ended by its share keeps
   its patch for the next session, like a time limit. The messages are the five in
   [Failure messages](#the-headless-agent), and the ticket's "Try again" stays.

A run is queued at intake whatever its repo's month holds: the check is the first reserve after a
worker claims it, which is after the clone and before any agent starts. A repo with no room fails
each such run there, and "Try again" works again once the month rolls over or the budget is raised.

**The sweep's charge.** A worker that dies mid-session leaves its reservation open and its usage
unknown. `endExpiredRun` charges the whole reservation (`settleExpiredSession`, see
[Lease and sweep](#lease-and-sweep)) before it requeues or fails the run. This is the one write to a
running run that does not check the worker.

### On the API and the board

`GET /api/repos` carries each repo's `budget` (`monthlyBudget`, `spent`, `reserved`,
`usedUp`), read through `repoBudgetView`, which counts another month's counters as 0 so the board
does not show last month's spend after a rollover that no run has triggered yet. `usedUp` is true
when under $0.25 is left. A run's summary carries `runCap`, the snapshot, and null for a run that
has not reserved. The dashboard shows a budget strip above the columns, one row per repo (every
repo, whatever the filter), and a run-cap meter on the card and the timeline header: the run's
own cost against its cap, `≥` when the cost is a lower bound, "cost unknown" with no bar when it is
null. The strip reads the repo's settled charges; the meter reads the current run's own metered
cost, not its charge, so a settled overshoot can show past the bar's end.

### Known limits of the budgets

- **A session can still overshoot its allowance, by less.** The proxy learns a call's cost only
  when the call ends. Each call's output is bounded by what the allowance left can pay for, but the
  calls already in flight are not subtracted from it, so parallel calls can each spend the same
  remainder; and a call's input and cache-write cost is not bounded at all. The settle charges the
  real cost, so a repo's `budget_spent` can pass its budget by that much; the next reserve then
  finds no room. The first acceptance run saw 9 to 24 percent of a session's allowance before the
  output was clamped to the remainder; the clamped figure has not been measured on a real run.
- **Cut-off streams are counted from what was read.** A stream cut short after its first event
  (`message_start`, which carries the input and cache tokens) is metered from what arrived: a lower
  bound, never zero, and it spends the allowance only if that cost reaches it. Treating it as
  unreadable would stop runs whenever Claude Code abandons a stream. So the output tokens of an
  abandoned stream can go uncounted. A reply whose usage cannot be read, or a stream cut before any
  usage arrived, is one unknown call and spends the whole allowance (the proxy refuses the next
  call; the settle charges at least the reservation).
- **A settle that throws three times halts the run, and the sweep settles it.** The phase stops
  writing (the same null a lost lease gives, so the trace reads `lease_lost`) and leaves the run
  `running` with its reservation open. When the lease expires the sweep charges the whole
  reservation to the run and the repo, then requeues or fails the run. The charge is the
  reservation, not the session's real cost, so it can be higher; the log has the failed attempts.
- **A settle whose commit was lost changes nothing the second time.** The charge matches only
  while the run's reservation is open, so a settle retried after a lost acknowledgement changes
  nothing.
- **A session that crosses a month's end is counted in neither month.** Its settle finds the repo's
  month changed and writes nothing to the repo; the run's own `budget_charged` still has it.
- **The factory's own price table is the measure.** A cost is an estimate, and a model it cannot
  price ends the run. The provider's bill has not been compared with it.

## Tracing

Tracing is optional and belongs to the worker. A headless worker with Langfuse settings exports one
trace per run, so a run's sessions, model calls, checks and pull request can be read in one place,
and the dashboard links to it. It only observes: nothing here changes what a run does, how long it
takes or what the timeline says. Setting it up is in the README's
[Tracing with Langfuse](../../README.md#tracing-with-langfuse).

### The port

`RunTracingPort` (`entities/run-tracing.ts`) is a run port like the others in
[the table](#the-headless-agent): `newTraceId()` (null when tracing is off), `startClaim` (returns
the claim's `ClaimTrace`) and `shutdown()`. A `ClaimTrace` has one method per fact the pipeline
reports: `startSession`, `recordModelCall`, `recordSessionUsage`, `endSession`, `recordCheck`,
`recordPublish` and `end`. Each takes typed fields (an id, a number, a date, a fixed label), never a
record of strings, so what a trace can carry is fixed by the types and not by a caller.

`adapters/tracing/` implements it with plain OpenTelemetry, not Langfuse's SDK, so the destination
stays swappable: only the exporter's URL, its auth header and the attribute names are Langfuse's.

| File                          | Does                                                                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `no-tracing-adapter.ts`       | The default: no trace id, a `ClaimTrace` that does nothing.                                                                   |
| `langfuse-tracing-adapter.ts` | OTLP over HTTP to `<LANGFUSE_BASE_URL>/api/public/otel/v1/traces`, Basic auth, in a `BatchSpanProcessor` with bounded queues. |
| `otel-run-tracing.ts`         | The provider, new trace ids, and a shutdown that gives up after `TRACE_SHUTDOWN_TIMEOUT_MS`.                                  |
| `claim-trace.ts`              | The spans of one claim.                                                                                                       |
| `trace-attributes.ts`         | Every attribute a span can carry, by name: the allowlist below.                                                               |
| `tracing-limits.ts`           | The queue, batch, delay and timeout bounds.                                                                                   |

`worker-runtime.ts` picks the adapter: Langfuse when `config.tracing` is set (`LANGFUSE_BASE_URL` and
both keys), the no-op otherwise, and puts it in `RunPorts.tracing`. The pipeline's hooks are in
`managers/github/run-pipeline/`: `claim-tracing.ts` starts the claim's trace and turns the finished
run into its outcome, `pipeline-manager.ts` wraps the whole claim and records the publication, and
`session-loop.ts`, `agent-phase.ts` and `checks.ts` report the sessions, the usage and the checks.
`startClaimTrace` returns the no-op trace when the run has no `trace_id`, whatever the port is, and
wraps whatever it gets in `guardedClaimTrace`.

### The trace

One trace per run, named `run`, with the id in `runs.trace_id` (see [Trace id on
runs](database.md#trace-id-on-runs)). Langfuse's own "session" field holds `owner/name#<issue>`, so
one issue's runs are listed together; the code calls that the trace group, because "session"
already means an agent session.

```
claim                 one per claim; a requeued run has several, as siblings
  session             one per agent session: number, and kind first | restart | retry | repair
    model call        one per metered call, typed as a Langfuse generation
    check             one per check, with its configured name and outcome
  publish             after the last session
```

- **Two spans stay open**, the claim's and the current session's. Model calls, checks and the
  publication are recorded after the fact with their own start and end times, so a call's span
  covers the upstream reply and a check's covers its container. A session that ends the run is left
  open and closed by the claim's `end`.
- **The claim's parent is a span that does not exist.** A trace id chosen in advance needs a parent
  span id, so every claim hangs off one fixed remote id (`0123456789abcdef`). A requeued run's
  claims are siblings under it, not a chain. Because that parent is missing, the claim also sends
  `langfuse.internal.is_app_root: true`, the only thing that makes Langfuse v4 treat a span as the
  trace's root, which its trace list filters on by default.
- **Failures are errors with a fixed cause.** A failed check, a session that ends with a failure,
  and a lost lease (on the session it cut short and on the claim) set `langfuse.observation.level`
  to `ERROR` and `langfuse.observation.status_message` to `check_failed`, `session_failed` or
  `lease_lost`, so Langfuse can filter and count them. The failure text stays in the session's
  metadata, and the cause is never anything an agent wrote.
- **Every span repeats the trace-level attributes** (name, trace group, `runId`, `ticketId`,
  `issueNumber`, `runLogUrl`), because Langfuse v4 reads them from each span. `runLogUrl` is the
  run's log on this machine, `http://localhost:<API_PORT>/api/runs/<id>/log`: the host is a constant
  because the API only answers loopback hosts, and the log itself is where the detail lives.
- **A claim ends with the run's status, `lease_lost` or `worker_error`.** The last is what a claim
  that threw leaves, and the claim's `end` runs in a `finally`.

### Costs

A model call's cost is Langfuse's own cost field, from the factory's price table (`pricedCall` in
`entities/model-usage.ts`, the one place a call is normalized and priced, so a trace and the
dashboard cannot disagree). The totals for a session, a claim and the trace go in metadata only
(`cost`, `costIncomplete`, `usageState`), so Langfuse does not add a call's cost into its own
total twice.

An unknown cost is never zero. A call with no price, or whose usage the meter could not read, carries
no model name (given one, Langfuse would price it from its own table) and `metadata.cost = unknown`;
unreadable usage is `metadata.usage = unknown`. `costIncomplete` is true for a session with an
unknown call or lost final usage, and for a trace whose usage state is anything but `exact`.

### The allowlist

A span carries only ids, numbers, the pull request's number and url, the run log's url, the model id
(only if it matches `MODEL_ID` after normalizing), check names, the fixed `RUN_FAILURES` texts and
fixed labels (run status, usage state, session kind, check outcome, `unknown`). It never carries a
prompt, a response, an issue's title or body, a diff, a patch path or any output or error text from
the agent, git, GitHub or a check. Each attribute is written by name in `trace-attributes.ts`; no
code spreads an object into a span or builds attributes from a record.
`github-run-tracing-allowlist.test.ts` plants a fake secret in the issue's body, the agent's log,
its final message and its errors and a failing check's output, and fails if the secret or the
issue's title appears in any exported span. This is the [timeline's rule](#trust-boundaries) applied
to a second destination.

### The proxy hands calls over after metering

The model proxy meters each call, adds it to the session's totals and calls `onUsage`; it then
hands the call itself to `onCall` (`ModelAccessPort.open({ runId, onUsage, onCall })`), and the
pipeline passes `ClaimTrace.recordModelCall` as that callback. The handoff is after metering and
after `onUsage`, once the reply has been forwarded in full, so it is off the path the agent's bytes
take. The call's end time is taken before either callback runs, so a slow one cannot stretch it.
`onCall` has its own `try/catch`, which logs the fixed `model proxy call callback threw`: a failing
sink changes nothing the agent sees and does not stop the usage totals.

### Failure isolation

Tracing may lose spans but never change a run.

- **A throw is swallowed.** `guardedClaimTrace` wraps every `ClaimTrace` method: a throw logs the
  fixed `tracing failed` (with the run id) and the run goes on. `startClaim` and `newTraceId` are
  guarded the same way.
- **An export failure logs a span count.** `trace export failed` carries how many spans, never the
  error, which can quote the URL and the Authorization header. The result handed on has no error.
- **The queue is bounded.** The `BatchSpanProcessor` holds `TRACE_QUEUE_MAX_SPANS` (2048) and drops
  any span beyond that; it exports 256 at a time, every 2 seconds, and gives up on an export after
  5 seconds.
- **Shutdown is bounded.** `runHeadlessWorker` calls `ports.tracing.shutdown()` after the proxy has
  stopped, so the last session's calls are in the flush, on the normal and the error path alike.
  It waits at most `TRACE_SHUTDOWN_TIMEOUT_MS` (5 seconds), never rejects, and leaves no timer.
- **Misconfiguration is refused, not ignored.** `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY` and
  `LANGFUSE_SECRET_KEY` must be all set or all unset. A headless worker that has the base URL and
  `LANGFUSE_PROJECT_ID` (what the API needs for links) but no keys stops at start with a fixed
  message, because it would run untraced while the dashboard offered links. A base URL with
  credentials, a query or a fragment, and a project id with anything but letters, digits, `-` and
  `_`, are refused too, since both end up in a link. The secret key joins the worker's redaction
  list and never reaches the agent's container or the proxy.

### Trace links on the API

The API never talks to Langfuse. With `LANGFUSE_BASE_URL` and `LANGFUSE_PROJECT_ID` set it builds
`RunSummary.traceUrl = <base>/project/<project id>/traces/<trace id>` from the run's `trace_id`, and
null when it has no configuration or the run has no trace id. The contract only accepts an `http` or
`https` URL (a local Langfuse is plain `http`), which keeps a `javascript:` URL from becoming a link.
The ticket page shows "Open trace" beside "View log" for a run that has one, in a new tab.

## Telegram

An optional entry point for one person: the bot drafts an issue from a message, creates it through
the GitHub App, starts the build as a second step and tells the owner when a pull request is ready
or a run failed. It is off unless `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ALLOWED_USER_ID` are set. The
setup is in the [README](../../README.md#telegram-bot).

```mermaid
sequenceDiagram
    participant O as Owner, in Telegram
    participant B as Bot: pnpm telegram
    participant DB as Postgres
    participant G as GitHub
    participant A as API, via smee.io

    O->>B: message, read by long poll
    B->>DB: INSERT telegram_updates ON CONFLICT DO NOTHING
    B->>DB: INSERT telegram_drafts (pending)
    B-->>O: preview with Create issue and Cancel
    O->>B: Create issue
    B->>DB: UPDATE draft pending to creating, RETURNING
    B->>G: create the issue (App token, Issues write)
    B->>DB: UPDATE draft creating to created
    B-->>O: the issue link and Start build
    O->>B: Start build
    B->>DB: UPDATE build_started_at WHERE NULL
    B->>G: add the factory label
    G->>A: issues.labeled, sender is the App's bot
    A->>DB: ticket, run, ticket_created
    B->>DB: look for the ticket every 2 s, up to 60 s
    B-->>O: Build queued, or the smee hint
```

### The process

- **Why a process of its own.** Telegram lets a bot have one long-poll consumer at a time, so the
  bot cannot be one of the workers, of which any number run. It is `pnpm telegram`
  (`telegram-bot/run-telegram.ts`), run once. It is outbound only: it opens connections to
  Telegram and GitHub and listens on no port, so it needs no tunnel and no Telegram secret to
  verify.
- **A third entry point.** `telegram-bot/` sits beside `routes/`, `cli/` and `worker/`: it calls
  managers only, and `telegram-runtime.ts` is its composition root (the pool, the adapters and the
  `TelegramContext` of ports, the owner's id, the dashboard address and the log). Its managers are
  the three entity managers for its tables and seven orchestrating ones in `managers/telegram/`:
  `update-router-manager` (who may act, then which handler), `command-manager` (`/repo`, `/status`,
  `/help`), `issue-draft-manager` (preview, Create issue, Cancel), `build-start-manager` (Start
  build), `ticket-retry-button-manager` (Try again), `host-decision-manager` (Allow and Deny) and `notification-manager`.
- **One bot at a time.** Before anything else `run-telegram.ts` takes a Postgres session advisory
  lock (`pg_try_advisory_lock`, key `TELEGRAM_BOT_LOCK_KEY`) on a dedicated connection it keeps for
  the life of the process; a second `pnpm telegram` on the same database logs that another bot is
  running and exits 1. The lock fails closed: if that connection ends, Postgres has released the
  lock, so the bot aborts its loops and exits 1 rather than run unguarded. It guards the database,
  so two bots with one token on two databases are still on the owner.
- **Three loops.** After checking that `GITHUB_APP_SLUG` names the App the bot acts as (`GET /app`:
  a slug of another App stops the start, so the sender rule below cannot be fooled by a typo) and
  starting the notification cursor, `run-telegram.ts` runs, side by side: the update loop
  (`getUpdates`, 30 s long poll, `AbortSignal.timeout` of 40 s, a 5 s backoff after an error), the
  notification task (every 5 s; the next run starts one interval after the last one ended, so two
  never overlap) and the retention task (hourly). The first SIGINT or SIGTERM stops the loops
  after the update in hand, and a second, past the debounce, exits 130, as the worker's does; the
  pool is destroyed last.
- **Config.** `loadTelegramConfig` (`pnpm telegram` only) holds every bot setting, so a mistake in
  one never stops the API or a worker. `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ALLOWED_USER_ID` are set
  together or not at all (neither means the bot is off, and `pnpm telegram` refuses to start). With
  both, it also requires `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_PATH`, `GITHUB_APP_SLUG` and
  the GitHub intake pair, and reports every missing name at once; none of its messages carries a
  value. `loadConfig` keeps only `GITHUB_APP_SLUG`, which the API and the workers read too. `FACTORY_DASHBOARD_URL` (optional) adds a ticket link to notifications. Leave it unset
  unless you read Telegram on the machine that runs the API: the API's Host check accepts
  `localhost`, `127.0.0.1` and `[::1]` and nothing else, so the link loads only where the reader
  opens it on that machine, and a phone that reaches the machine another way is still refused.
  `TELEGRAM_DEFAULT_REPO` (optional, `owner/name`) is the repository used until `/repo` picks one.
  `GITHUB_APP_SLUG` is read by the API as well, for the sender rule.

### Asking for a host

A refusal the gate reports for a name that is not on the list becomes a `network_requests` row, at
most 3 per run, and a `host_refused` event carrying only the request id: the host is the agent's
choice, so the timeline never has it. The bot reads the row and asks the owner. The worker re-reads
the ticket's granted hosts every 2 s and reloads the running gate when they change.

```mermaid
sequenceDiagram
    participant A as Agent container
    participant G as Gate
    participant W as Worker
    participant DB as Postgres
    participant B as Bot
    participant O as Owner

    A->>G: CONNECT to a host not on the list
    G-->>A: refused
    G->>W: refusal line
    W->>DB: request row and host_refused event
    B->>DB: read the event and the request
    B->>O: host, repo, issue number, Allow and Deny
    O->>B: Allow
    B->>DB: decide once, host_decided event
    alt run still going
        W->>DB: read granted hosts
        W->>G: reload the list
        A->>G: CONNECT again
    else run failed
        B->>DB: queue the ticket again
    end
```

### Adapters and ports

- **`telegram-bot-adapter.ts`** is plain `fetch` over four methods: `getUpdates`, `sendMessage`,
  `answerCallbackQuery` and `editMessageReplyMarkup`. Every reply is parsed with a zod schema
  (`telegram-update-schema.ts`), one malformed update is dropped from a batch without failing it,
  and `allowed_updates` asks for messages and button presses only. Messages go out as plain text,
  never with `parse_mode`, so nothing in a message can be read as markup. The token is part of the
  request URL, so a failure is thrown as `TelegramRequestError` carrying the method and the status
  and never the URL, the body or the token.
- **`github-issues-app.ts`** is the second GitHub adapter, beside the worker's `github-app.ts`. It
  signs the App JWT, reads the App's slug and mints an installation token narrowed to one
  repository and `issues: write`, then creates an issue or adds a label. A 4xx is `refused`; a
  timeout, a 5xx or a thrown error is `unknown`, because the write may have happened. A create
  whose 2xx body cannot be read is `unknown` too, since the issue's number is lost; a label write's
  2xx is `done` whatever its body, since the status says it was written. The worker's token keeps
  the permissions it had.
- **Ports.** `TelegramPort` and `TelegramGithubPort` (`entities/telegram.ts`) are what managers
  call, so the tests run the managers against `createFakeTelegramPort` and `createFakeGithubIssues`
  and the adapters against a fake of Telegram's HTTP API.

### Who may act

`update-router-manager.handleUpdate` accepts an update only when its sender is
`TELEGRAM_ALLOWED_USER_ID` and the chat is private, and it checks that on every update, a button
press included, so a forwarded button or a group chat gets nothing. Anyone else gets no reply and
no stored row; the log has the numeric ids and nothing they wrote. An accepted update is stored in
`telegram_updates` first (`ON CONFLICT DO NOTHING`; no row back means it was handled) and routed
second, so each update is handled at most once. A handler that throws is logged by class name and
the owner gets "Something went wrong. Try again in a moment."; the next update goes on as usual. A
crash between the store and the handler loses that one update's action and never repeats it.

### Drafts

A message that is not a command starts a draft: the first non-blank line is the issue title, the
rest the body, each trimmed and otherwise as typed (line breaks become `\n`). A title over 256
characters or a body over 60,000, counted after trimming, is refused before any row exists. The repository is the one `/repo` stored in `telegram_state`, else
`TELEGRAM_DEFAULT_REPO` if it is connected; the choice is checked against the connected
repositories again when it is used. The preview shows the repository, the title and the first 300
characters of the body, with Create issue and Cancel. A button carries only an id (`create:<id>`,
`cancel:<id>`, `build:<id>`, `retry:<id>`, `repo:<id>`, under Telegram's 64-byte limit), and
everything else is read from the database when it is pressed.

`/status` lists the selected repository's queued, in-progress and review tickets as `#<n> <stage>`
and never a title: the first 30, then `and N more`, so the reply stays under Telegram's size limit.
A repository the owner chose with `/repo` counts only while it is connected; once it is
disconnected the bot falls back to `TELEGRAM_DEFAULT_REPO`, or asks for `/repo`.

### Create issue and Start build

Both are decided by a conditional `UPDATE`, never by a read first, so a double press or two presses
at once act once. `draft-claim.ts` holds the draft's moves: `pending` to `creating` (the claim),
`creating` to `created` (with the issue number), `creating` back to `pending` (the claim released)
and `pending` to `cancelled`. Each is `UPDATE ... WHERE id = ? AND status = <from> RETURNING`, so of
racing presses exactly one gets a row and reaches GitHub; the others answer from the draft's
current state ("already created", with the link; "maybe created"; "busy"; "no longer available").

- **Create issue.** The press that holds the claim mints a token and creates the issue. `refused`
  releases the claim, so the same button can be pressed again, and answers with a fixed "GitHub
  refused" reply. `unknown` leaves the draft `creating` and answers "Not sure the issue was
  created. Check GitHub before sending again."; there is **no automatic retry**, because a second
  create could open a duplicate and only the owner can look. `done` marks it `created`.
  Creating an issue starts nothing: the next reply carries the Start build button.
- **Start build.** `telegram_drafts.build_started_at` is set by one conditional update (`status =
'created' AND build_started_at IS NULL`), and only the press that set it adds the `factory`
  label. A refused label clears the mark and sends a fresh button; an unknown one keeps the mark
  and says so. The label then travels GitHub, smee.io and the webhook, which is normal intake.
- **The watch.** After a label that was added, the bot looks for the ticket (`ticketManager.findOneByIssue`)
  every 2 s for up to 60 s, once more after the deadline, and answers "Build queued for #N." or
  "Label added to #N, but no ticket yet. Is `pnpm smee` running?". The watch is not awaited by the
  update loop, so the next update is not held up for a minute, and it is not tracked at shutdown:
  a restart inside that minute loses the follow-up message, though never the label or the ticket.
  It reports any ticket for that issue number, so an old Done or Failed one counts as queued.

### The App-bot sender rule

The label Start build adds is made by the App, so GitHub names its sender `<slug>[bot]`. A bot
cannot be on a repository's allowlist, so `trigger-manager` accepts that one login, from
`AppConfig.github.appBotLogin` (`GITHUB_APP_SLUG`, lowercased, plus `[bot]`). Everything else about
the trigger is unchanged: the label, the connected repo and the daily cap still apply, and a ticket
shows `labelled by factory-app[bot]` on its `ticket_created` event. The alternatives were adding the
bot to each repository's allowlist by hand, which the allowlist's login pattern refuses, and
labelling with a personal access token, which would put a broad personal credential on the machine.

The residual trust: the rule accepts a label from whoever can make GitHub send it as the App, and
that takes the App's key to mint a token with `issues: write`. The key is on the machine already,
and the worker's own token asks for `issues: read`, so a worker cannot label. If the worker's
token is ever widened to write issues, or the key reaches another process, recheck this rule.

### Notifications

`notification-manager` polls the `events` table rather than being called by the writers, so the
worker and the webhook know nothing of Telegram. `telegram_state.notified_event_id` is the cursor.

- **What it reads.** Events after the cursor, of the types `pull_request_opened`,
  `pull_request_updated`, `pull_request_reopened`, `pull_request_merged`, `pull_request_closed`,
  `pull_request_conflicted`, `pull_request_conflicts_cleared` and `run_finished`, in id order, 50 at
  a time. A `run_finished` is told only when its run `failed`. A pull request opened, updated or
  reopened reads "is ready for review".
- **The settle window.** An event is read only once it is 10 s old: its `created_at` must be at
  or before `clock_timestamp()` minus the window. Ids are handed out when a transaction inserts,
  not when it commits, so a slow transaction can commit an older id after a newer one was read;
  with the cursor already past it, that event would never be sent. The window gives it time to
  commit.
- **The cursor.** `startCursor` sets it to the newest event id on the first start only (`0` when
  there is no event yet; `NULL` means never started, and nothing is sent while it is), so a first
  start does not replay history and a restart replays nothing. It moves after each event's send
  attempt. A failed send is logged and skipped, not repeated, because Telegram may have accepted a
  message whose answer was lost: at most once, and a crash repeats at most the event in flight.
  Two failures are the exception, and the batch stops with the cursor where it was so the next run
  sends from the same event: a 429, where Telegram said it refused the message, and no answer at
  all (`NO_RESPONSE_STATUS`, the network was down), which almost always leaves the message unsent.
  The second is retried only for ten minutes (`NOTIFICATION_GIVE_UP_MS`), then skipped, so a fault
  that never clears cannot block the rest; a connection that broke after Telegram took the message
  can send it twice. An event whose message
  cannot be built throws, and the cursor stays; after ten minutes (`NOTIFICATION_GIVE_UP_MS`) the
  event is logged by class name and skipped, so one poison event cannot block the rest.
- **Content.** A failure message names the repository, the issue and the stored failure text
  (`RUN_FAILURES`), with links to the pull request (when the event's own run has one), the issue
  and, when `FACTORY_DASHBOARD_URL` is set, `<url>/tickets/<id>`. The text is fixed except for one
  case: a run that ends because a check could not run reads `Check "<name>" could not run`, with
  the name the owner configured for that repo (`^[a-z0-9][a-z0-9-]{0,39}$`, set through the
  repo's config, never by an agent, git, GitHub, Telegram or an issue) and nothing else that
  varies. A check that fails or times out ends only the session, so its run reads
  `Gave up after 3 agent sessions`. `SIMULATED: ` leads a message whose event was simulated.
  Tickets of every origin and repository notify; the bot does not look at the repository's status.
- **Try again.** A failure message carries the button only while `isTicketRetryable` holds for the
  ticket as it is when the message is sent.

### Retry from Telegram

`ticket-retry-button-manager` calls `ticketRetryManager.retryFailedTicket({ source: 'telegram' })`,
the same decision the dashboard's button makes, with the same refusals, each mapped to its own fixed
reply (`RETRY_REFUSAL_REPLIES`). A success replies "Queued again" and removes the buttons, and the
timeline shows `run_queued` "Run queued again from Telegram" with the actor `telegram`. The new run
publishes onto the ticket's own branch and pull request, as any retry does. Only a failure message
carries the button: the "closed without merging" message has none, though the dashboard can still
retry that ticket.

### What leaves the machine

Telegram keeps a bot's chats on its servers and does not end-to-end encrypt them, so a message is
built from fixed templates (`telegram-messages.ts`, `telegram-notification-messages.ts`) filled with
repository names, issue and pull request numbers, stage names, the stored failure texts (fixed,
apart from the owner-configured check name described under Notifications) and links. Never a
ticket's title or body, agent output, a check's output, git or GitHub or Telegram
error text. The one exception is the draft preview, which echoes the owner's own words back to them.
Those words go to GitHub as the issue once Create issue is pressed.

### Telegram retention

`telegram_updates` rows older than 7 days (by `received_at`) and `telegram_drafts` rows older than 7
days (by `created_at`, any status) are deleted hourly. Update ids exist only to drop a repeat that
Telegram sends after a restart or a lost confirmation. A press on a draft that retention removed is
answered "This button is no longer available."

### Known limits

- **A missed label is not caught up.** If `pnpm smee` is down, the webhook is lost and no ticket
  appears; the watch's smee hint is the only sign. Adding the label again, by hand, queues it.
- **The watch loses its message at a restart** (above).
- **An unknown write is left to the owner.** Neither the create nor the label is repeated
  automatically when GitHub's answer is unclear.
- **No log redactor.** The bot has no run log and no list of secrets to hide: its log carries fixed
  text, ids, task names and error class names, and the token lives only in the Telegram adapter,
  whose errors never quote it.
- **Explain is not here.** An investigating agent behind an Explain button on a failure message is a
  follow-up (AF-16), and the failure message shows no such button.
- **The agent reaches no host service.** Its network has no route out and, in isolated gateway mode
  (Docker Engine 28), no host address on it; the gate refuses
  private addresses, so this machine's Postgres and API are out of reach.

## Trust boundaries

Issue, comment and review text is written by people the repo's allowlist admits and read by an agent that can run shell
commands, so the design assumes the agent's output is hostile.

- **The agent holds one credential, and it is worthless outside its run.** It gets a per-run
  stand-in that only the worker's model proxy accepts, and only while that run's session is open,
  and the checkout. It never gets the model key or the GitHub token: clone, push and the API calls
  happen on the host. Its container is on its run's internal network with `Bash` allowed and can
  still spend through the proxy, up to its session's allowance ([Limits and budgets](#limits-and-budgets)),
  so use a dedicated key with a low spend limit.
- **Nothing the agent wrote reaches the timeline.** Messages are fixed (`RUN_FAILURES`, the PR
  number, a check's configured name). Everything else goes to the redacted run log.
- **Nothing the agent wrote reaches a trace either.** A span carries ids, numbers, fixed labels and
  check names from the allowlist in [Tracing](#the-allowlist), and links to the run log for the rest.
  The Langfuse secret key stays in the worker, and the run log redacts it.
- **Nothing the agent wrote reaches Telegram either.** The bot's messages are fixed templates
  filled with stored facts, plain text, and it acts only for `TELEGRAM_ALLOWED_USER_ID` in a private
  chat; see [What leaves the machine](#what-leaves-the-machine).
- **Host check.** `hostGuardPlugin` (`plugins/host-guard.ts`) runs on every request, the webhook
  scope included, and answers 403 unless the `Host` header's hostname is `127.0.0.1`, `localhost`
  or `[::1]`. That closes DNS rebinding: a page on another origin that resolves its name to
  `127.0.0.1` still sends its own name as `Host`. The cost: with `API_HOST=0.0.0.0` the CLIs
  (`intake:sample`, `repo:configure`, `smee`) build `http://0.0.0.0:3000`, send that as `Host` and
  get 403. `pnpm smee` is unaffected on the default `API_HOST`: smee-client drops the original
  `Host`, so the forwarded request carries the target's. A tunnel that forwards the public `Host`
  would be refused unless it rewrites it.
- **API token.** `PATCH /api/repos/:repoId/config` needs `Authorization: Bearer <FACTORY_API_TOKEN>`
  (`routes/api-token.ts`: a `preValidation` hook, a timing-safe compare, 401 with the message
  "Missing or invalid API token"). With no token configured the route always answers 401.
  `pnpm repo:configure` sends it. Config requires the token whenever GitHub intake is configured,
  which includes `AGENT=claude-headless`: the allowlist and the checks decide who can make the
  factory run what.
- **The retry route.** `POST /api/tickets/:ticketId/retry` is the one write the dashboard's browser
  makes, and the browser holds no token. `requireSameOriginOrApiToken` (`routes/same-origin-or-token.ts`,
  a `preValidation` hook) lets a request through on either proof: the API token as above, or an
  `Origin` header whose host is the request's own `Host` with `Sec-Fetch-Site` not `cross-site`,
  which a page on another site cannot send. A request with neither, a local script included, gets
  401 "Missing or invalid API token". That proof stops other sites from driving the route through
  a visitor's browser; it does not stop a local process, which can set its own `Origin`, so the
  Host check and loopback binding still do that work. Under it, `crossSiteGuardPlugin` refuses any
  `POST`, `PUT`, `PATCH` or `DELETE` whose `Origin` names another host or whose `Sec-Fetch-Site`
  is `cross-site` with 403, a valid token or not.
- **Run log route.** `GET /api/runs/:runId/log` (`run-log-routes.ts`, `run-log-mediator.ts`,
  `run-log-reader-adapter.ts`) streams `text/plain` with `cache-control: no-store`. It takes no token,
  because a browser link cannot carry one. Every case with no log answers one and the same 404 in
  the JSON envelope (`RunLogNotFoundError`): an unknown run, a null `log_path`, a path outside the
  workspaces directory, and an API that has no workspaces directory. That last one is the API
  running without `AGENT=claude-headless`, whose `config.headless` is null: it serves no log at all.
  The reader requires an absolute path, resolves it with `realpath` and checks it is inside
  `realpath(FACTORY_WORKSPACES_DIR)`, opens with `O_RDONLY|O_NOFOLLOW|O_NONBLOCK` and requires the
  open handle to be a regular file.
- **Residuals.** The log route is unauthenticated: the Host check and loopback binding are the only
  barrier, and anyone who can reach the API with a loopback `Host` can read any run's log by its
  sequential id. A hard link or a swapped intermediate directory, made by someone with write access
  to the workspaces directory as the worker's own user, is not defended against.

## Known limits of the headless run

- **A worker killed with SIGKILL leaves its container running for about a minute.** The worker
  can no longer `docker kill` it, but the alive counter stops with the worker, so the container's
  watchdog ends the agent after `WATCHDOG_STALE_SECONDS` (60) without a change ([Watchdog and alive
  counter](#watchdog-and-alive-counter)), and a later worker's janitor removes anything left
  ([Labels and the janitor](#labels-and-the-janitor)). The sweep then queues the run again, or
  fails it when it has no session left, and does not touch the workspace.
- **A git timeout reads `git <subcommand> failed: SIGKILL`** in the log, and killing git does not
  kill the processes it started.
- **A foreign commit on the branch stops the issue**, except the exact commit a review looked at
  ([Request changes](#request-changes)). A run that finds a commit on
  `factory/issue-<n>` that no run of the ticket recorded ends "The branch has commits the factory
  didn't make" and pushes nothing; nothing in the factory clears that, so the commit has to be
  removed or the branch deleted by hand first.
- **A merged pull request on the branch fails the publish** ("Publishing to GitHub failed"): the
  factory never opens a second pull request for a branch that has a merged one, and pushes
  nothing onto it. A merge that lands between that lookup and the push still gets the push; the
  ticket stays `done` all the same.
- **The lease sweep can pull a settled ticket back.** The sweep sets the ticket's stage without
  looking at it, unlike a run's own end, which moves only a ticket still `in_progress`. If a worker
  dies during a retry run while its pull request is merged, the ticket goes `done` → `queued` (or
  straight to `failed` when the run has no session left), and the next claim spends a session
  before it finds the merge and ends `failed`. Nothing is pushed, but the ticket is left `failed`
  with a merged pull request, and a later "Try again" repeats it.
- **A pull request closed before a retry's reopen is reopened.** The retry is the owner's own
  request, so the ticket stays `failed` with an open pull request, and it can be retried again.
- **The daily limit is counted before the insert**, for a retry as for a label, so two clicks that
  race can go one past it.
- **`runs.pull_request_number` has no index**; the outcome lookup scans it. Fine at this scale.
- **The default branch is fetched from GitHub on every run**, because nothing stores
  `repos.default_branch`.
- **A killed worker's open spans are never exported.** The claim's span and the current session's
  are exported when they end, so a SIGKILL loses them, along with up to the last 2 seconds of
  finished spans. The requeued run continues in the same trace and is marked cost-incomplete.
- **Tracing has not run against a real Langfuse.** The tests use a fake receiver; the acceptance
  list in [`testing.md`](testing.md#tracing-manual-acceptance) says what is still unconfirmed.
- **Usage monitoring has its own deferred list**, [Deferred](#deferred): the model pin is advisory
  and the agent's egress is not restricted. The spending limits have theirs,
  [Known limits of the budgets](#known-limits-of-the-budgets).

## The agent seam

```ts
type CodingAgent = {
  name: string;
  simulated: boolean;
  workTicket: (input: {
    ticket;
    brief: SessionBrief; // why this session starts: first, restart, retry or repair
    conversation: RunConversation; // comments, and the review on a review run
    workspacePath: string | null; // the session checkout
    signal: AbortSignal;
    runId: number;
    env: Record<string, string>; // what its container is given to reach the model
    controlPath: string | null; // the claim's control directory, outside the checkout
    writeLog: (line: string) => void;
    reportStep;
  }) => Promise<AgentOutcome>;
};
```

`worker-runtime.ts` picks the agent from `AGENT` through `WIRINGS`: `simulated` or
`claude-headless`. `worker-manager` runs the simulated one: it records each reported step as an
event, then the outcome, and passes it no workspace, an empty `env`, no control path, a signal that
is never aborted and a no-op `writeLog`. The headless agent is run by `pipeline-manager`, which
owns the workspace, the signal and the model session (`env` is what that session returned), and
reports the steps itself. The simulated agent ignores `brief`; the headless agent turns it into
the prompt. A new agent implements this type and registers in `WIRINGS`;
no manager changes. The simulated agent inspects a file, prepares an edit and runs a check,
sleeping `SIMULATED_STEP_DELAY_MS` between steps. A ticket labelled `simulate:fail-check` fails
its check.

## SIMULATED labelling

Nothing simulated may read as real, and nothing real as simulated.

| Where                          | Source                                                                           |
| ------------------------------ | -------------------------------------------------------------------------------- |
| Card badge                     | the current run's `agent === 'simulated'`                                        |
| Card agent chip                | any other non-null `runs.agent`: the name and the run's worker id                |
| Timeline event                 | the stored `events.simulated`                                                    |
| "reported by agent" label      | `payload.source === 'agent_reported'`, set only by the server                    |
| Intake events                  | always `false` (the intake is real, webhook events included)                     |
| `run_claimed`                  | always `false` (the claim is real)                                               |
| Agent steps and `run_finished` | `agent.simulated` (the worker); `false` for an external agent's own              |
| Headless agent's events        | `false`; `payload.source` is `agent_observed` for its steps, `worker` for checks |
| Telegram notification          | the stored `events.simulated` of the event it tells of: a `SIMULATED: ` prefix   |

The badge is computed on the server (`board-mediator.ts`); the web renders it and never infers it.
An external agent's run shows the chip, never SIMULATED, and its events show "reported by agent":
the label says the agent reported the step, not that the factory verified it. Both live in
`RunBadge` and `ReportedByAgentLabel`.
