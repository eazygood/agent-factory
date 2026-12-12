# Architecture

## Overview

One pnpm monorepo, four runtime pieces: the Fastify API, one or more workers, the React
dashboard, and Postgres. The API and the workers never talk to each other; Postgres is the queue.
The one other thing they share is the workspaces directory, where a headless worker writes run
logs and the API reads them.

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
    end

    CLI["cli/: pnpm intake:sample"]
    GH["GitHub, via smee.io: pnpm smee"]
    GHAPI["GitHub: API and git remote"]
    DOCKER["Docker: agent and check containers"]
    LOGS[("Workspaces directory: run.log")]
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
    LOOP --> AGENT
    AGENT -->|"headless only: clone, push, open PR"| GHAPI
    AGENT -->|"headless only"| DOCKER
    AGENT -->|"headless only"| LOGS
    R -->|"GET /api/runs/:runId/log"| LOGS
    MAN --> REPO --> DB
```

`pnpm dev` runs the API and the Vite dev server together; Vite proxies `/api` to the API. The
CLI reaches the API over HTTP, as GitHub's webhook does (through `pnpm smee`, see
[GitHub intake](#github-intake)), and so does a Claude Code session running the `/factory` skill
(see [External agents](#external-agents)). The worker is its own process with its own pool. With
`AGENT=claude-headless` it also drives Docker and GitHub (see
[The headless agent](#the-headless-agent)).

`packages/contracts` holds the zod schemas the API and the web exchange (`ids`, `workflow`,
`repo`, `ticket`, `errors`).

---

## Layers

```
Routes → Mediators → Managers → Repositories → Adapters
```

Dependencies move **downward only**. Never skip a layer, never call upward.
`eslint.boundaries.mjs` (spread into `eslint.config.mjs`) enforces this with
`no-restricted-imports` for `cli/`, `worker/`, `routes/`, `plugins/`, `mediators/`, `managers/`
and `repositories/`, so a shortcut fails `pnpm lint`.

| Layer            | May call                                | Must not                                                                  |
| ---------------- | --------------------------------------- | ------------------------------------------------------------------------- |
| **Routes**       | Mediators                               | touch managers, repositories or adapters                                  |
| **CLI / worker** | Managers ¹                              | touch repositories, adapters, mediators or routes                         |
| **Mediators**    | Managers                                | touch repositories or adapters; import a sibling mediator                 |
| **Managers**     | their own entity's Repository, Managers | call upward; touch another entity's repository; touch adapters ²          |
| **Repositories** | the database through a `DbExecutor`     | call upward; import another repository (spanning tables is a manager job) |
| **Plugins**      | adapters                                | reach managers, repositories or routes                                    |

¹ `worker/worker-runtime.ts` is a composition root: it builds the pool, the agent and the
adapters behind the headless agent's ports, so it is exempt, as `app.ts` is for the server.
² The one exception is `withTransaction` from `postgres-adapter`: a manager owns the transaction
boundary, opens it, and hands the executor down.

### Entity and orchestrating managers

- **Entity managers** (`repo-`, `ticket-`, `run-`, `event-`, `delivery-manager`) own one table and
  call only its repository. Lint pins each to its own repository.
- **`timeline-manager`** is the one way an event is written: `recordEvent` inserts the event and
  bumps the ticket's `updated_at`, moving its stage when the event changes it, so the board never
  lags the timeline.
- **Orchestrating managers** (`intake-`, `worker-`, `external-run-`, `board-`, `run-lease-manager`
  and the six in `managers/github/`) own no table. They call entity managers, and open the
  transaction where several writes must land together. The GitHub ones live in `managers/github/`,
  so they carry no `github-` prefix: `webhook-manager` (the signed delivery and its dispatch),
  `installation-manager`, `trigger-manager`, `trigger-queue-manager` and `outcome-manager`.
  `run-pipeline/pipeline-manager` is the headless run; `prepare`, `checks`, `commit`, `publish`,
  `records` and `context` are its helpers, beside it in `managers/github/run-pipeline/`.
  (`webhook-manager` is not `intake-manager`, which is the generic intake; `run-pipeline` is not
  `run-manager`, which owns the `runs` table.)
- **One import point.** `managers/index.ts` re-exports every manager as a namespace, and
  `managers/github/index.ts` the GitHub ones, so a mediator or the worker writes
  `import { githubManager } from '../managers/index.ts'` and calls
  `githubManager.webhookManager.receiveDelivery(…)`. The run-pipeline helpers stay internal. A
  manager never imports a barrel, because the barrel loads every manager and the import would
  loop; `eslint.boundaries.mjs` rejects it. Nothing forces an outside layer to use the barrel,
  and tests import the unit under test directly.

### Errors

Errors bubble to the one handler in `routes/error-handlers/error-handler.ts`, which maps them to
the `{ error: { code, message } }` envelope from `packages/contracts/src/errors.ts`. Routes never
catch. The codes are `invalid_request` (400, and 409 for a run conflict), `unauthorized` (401),
`not_found` and `internal`.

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
            W->>G: workTicket({ ticket, workspacePath, signal, writeLog, reportStep })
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
  `connected`, and stamps `claimed_at` and `heartbeat_at`. Concurrent workers each take a different
  run; none waits and none takes one twice. A run of a disconnected repo is skipped and stays
  queued.
- **In flight.** The first SIGINT or SIGTERM aborts the idle sleep and the worker's `AbortSignal`.
  A second one at least `SIGINT_DEBOUNCE_MS` (1 s) later exits at once with code 130
  (`SIGINT_EXIT_CODE`); an earlier one is the same keypress, because `pnpm` forwards Ctrl-C and the
  worker receives SIGINT twice within milliseconds. What the first signal does depends on the
  agent. The simulated agent is never aborted: its run reaches the final state, then the worker
  logs `stopped` and exits. The headless agent is stopped through the signal (see
  [Signals](#signals)). A second signal abandons whatever is running: a simulated run stays
  `running` and blocks its ticket (`runs_one_active_per_ticket`) until someone edits the row, and
  a headless run is failed by the lease sweep. A second SIGTERM also exits 130, not 143.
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
[The headless agent](#the-headless-agent)); the server itself makes no call to GitHub. The one
delivery that reports back is `pull_request.closed`, which moves the ticket to Done or Failed.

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
  `{ webhookSecret, owner }`, the owner lowercased because GitHub logins are case-insensitive.
  With neither it is `null`, and the route is not registered at all: there is nothing to verify a
  delivery against. `SMEE_URL` (https) is the smee.io channel that `pnpm smee` forwards from.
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
  `installation_removed`, `issue_labeled`, `pull_request_closed`, or `ignored` for any event and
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

| Webhook kind                                                | Handler                                   | Effect                                                                                                                                       |
| ----------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `installation.created`, `installation_repositories.added`   | `installation-manager.connectRepos`       | Only if the account login is `FACTORY_GITHUB_OWNER`: upsert each repo by `github_id` as `connected`, set `installation_id`, allow the owner. |
| `installation.deleted`, `installation_repositories.removed` | `installation-manager.disconnectRepos`    | `disconnected` for the repos tied to that installation (all of them for `deleted`). Not gated on the owner.                                  |
| `issues.labeled`                                            | `trigger-manager.triggerFromLabel`        | The trigger below.                                                                                                                           |
| `pull_request.closed`                                       | `outcome-manager.recordPullRequestClosed` | The outcome below.                                                                                                                           |
| `ping` and every other event                                | none                                      | 200 `ignored`; the delivery row is still stored.                                                                                             |

- **The trigger.** `triggerFromLabel` compares the label (case-insensitively) with
  `FACTORY_LABEL`, then needs the repo to exist and be `connected`, the sender (lowercased) to be in
  `repos.allowed_senders`, and fewer than `MAX_RUNS_PER_REPO_PER_DAY` (20) runs created for the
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
  considered; any other pull request is 200 `ignored`, as is one no run owns. `recordPullRequestClosed`
  finds the run by the repo's `github_id` and the PR number (`runManager.findOneByPullRequest`,
  newest run first) and, in the delivery's transaction, records `pull_request_merged` with the
  ticket moved to `done`, or `pull_request_closed` (closed without merging) with it moved to
  `failed`. The messages carry the PR number and nothing else. Events carry the actor
  `github-webhook`, `simulated: false` and `payload { source: 'webhook', deliveryId }`. A relabel on
  a failed ticket retries it.
- **Managers.** `webhook-manager`, `installation-manager`, `trigger-manager`,
  `trigger-queue-manager` and `outcome-manager` are orchestrating: they own no table
  and import only managers and `withTransaction`. `delivery-manager` is an entity manager for `deliveries`, pinned to
  `delivery-repository` in `eslint.boundaries.mjs`. The route calls `github-webhook-mediator`,
  which only forwards to `webhook-manager`.
- **Repo config.** `PATCH /api/repos/:repoId/config` (`routes/repo-routes.ts`, through
  `repo-config-mediator` and `repo-manager`) edits a repo's allowlist and its check commands. It is
  what `pnpm repo:configure` calls, after looking the repo id up in `GET /api/repos`. Logins are
  stored lowercased. The allowlist takes plain logins only: a bot sender (`app[bot]`) parses, but can
  never be on the allowlist, so its labels are ignored.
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

    W->>DB: claim: run_claimed, ticket in_progress, heartbeat_at set
    W->>DB: fenced: workspace_path, log_path
    W->>GH: installation token, default branch
    W->>GH: git clone, cut factory/issue-N-run-ID
    W->>DB: fenced: branch
    W->>D: claude -p, stream-json lines become steps
    W->>D: export patch: git add -A, git diff --cached
    W->>W: gate 1 on the patch
    loop each repo check
        W->>D: sh -c command, its own container
        W->>DB: check_ran
    end
    W->>W: fresh clone, apply, commit, gate 2
    W->>GH: git push, open PR
    W->>DB: fenced: PR number and url
    W->>GH: request review
    W->>DB: fenced: succeeded, then pull_request_opened and run_finished, ticket review
```

- **Wiring.** `WIRINGS` in `worker-runtime.ts` maps `AGENT` to the agent and, for
  `claude-headless`, a `HeadlessWiring`: the ports, the owner (`FACTORY_GITHUB_OWNER`, who gets the
  review request) and the secrets to redact (the Anthropic key, the webhook secret, the App's
  private key and `FACTORY_API_TOKEN`). The key file is read once at start; an unreadable file is a
  startup error with a fixed message that does not quote the path. Wiring is built before the
  database pool, so a bad configuration leaves no connection open.
- **Ports** (`entities/run-ports.ts`, bundled as `RunPorts`). A manager sees only the types; each
  adapter owns its own timeout.

| Port            | Does                                                                       | Adapter                                                                               |
| --------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `WorkspacePort` | `run-<id>/` under `FACTORY_WORKSPACES_DIR`: `repo/`, `publish/`, `run.log` | `workspace-adapter.ts`                                                                |
| `SandboxPort`   | `runCheck` and `exportPatch`, one container each                           | `sandbox-adapter.ts`                                                                  |
| `GitPort`       | clone, branch, head, path gates, apply and commit, push                    | `adapters/git/`: `git-adapter.ts`, `git-runner.ts`, `git-patch-*.ts`                  |
| `GithubPort`    | installation token, default branch, bot identity, open PR, request review  | `adapters/github/`: `github-app-adapter.ts`, `github-app-jwt.ts`, `github-request.ts` |
| `RunLogPort`    | open the redacting run log                                                 | `run-log-adapter.ts`                                                                  |

Both the agent and the sandbox start containers through `RunContainer`
(`entities/container-runner.ts`, implemented by `docker-adapter.ts`).

- **One run, in order.** `headless-worker.ts` claims through `claimNextRun`, `headless-run.ts`
  starts the heartbeat and `pipeline-manager.workClaimedHeadlessRun` does the work:
  1. Remove the workspaces of the ticket's earlier runs, log included (best effort).
  2. A repo with no checks fails here, "No checks configured for this repo", before anything is
     cloned or spent.
  3. Prepare the workspace and open the run log. Record `workspace_path` and `log_path`.
  4. Mint an installation token for that one repo (`contents` and `pull_requests` write), take the
     default branch from `repos.default_branch` or, when it is null, from GitHub, and clone it
     single-branch with the token in an `http.extraheader`, never in the URL or the stored config.
     The header reaches git through the environment (`GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_0`,
     `GIT_CONFIG_VALUE_0`, git 2.31 or later), never its argv, where `ps` would show it. Cut
     `factory/issue-<n>-run-<runId>` and record the branch.
  5. Run the agent in its container. Stream lines become steps; see below.
  6. Export the patch from a container and check it (gate 1), before any check runs, so files a
     check leaves behind (`dist/`, `coverage/`, a changed lockfile) never reach the pull request.
  7. Run each check in its own container. The first one that does not pass ends the run.
  8. Apply the patch to a fresh clone cut from the base commit, commit as the App's bot identity
     with the subject `<issue>: <title>` (72 characters at most) and check the commit's real paths
     (gate 2). Push and open the pull request (title is the issue's; body lists each check's exit
     and ends `Closes #<n>`).
  9. Record `pull_request_number` and `pull_request_url` at once, then request a review from
     `FACTORY_GITHUB_OWNER`. A failed review request fails the run "Publishing to GitHub failed",
     but the run keeps the pull request, so closing it still moves the ticket.
  10. Finish the run `succeeded`, write `pull_request_opened` (stage `review`) then `run_finished`,
      and remove `repo/` and `publish/`. The log stays. A run that fails keeps its checkout for a
      post-mortem (the ticket page shows the path) until the ticket's next run removes it, or the
      retention does.
- **The agent container.** `docker run --rm --user 1000:1000 --network bridge` with the checkout
  mounted at `/workspace`, running `claude -p` with `--output-format stream-json`, `--max-turns`
  `AGENT_MAX_TURNS` (60), the tools `Read,Glob,Grep,Edit,Write,Bash` allowed, `WebFetch` and
  `WebSearch` disallowed, an empty MCP config and `--dangerously-skip-permissions`. The Anthropic key
  reaches the container through the docker CLI's environment; only its name is in the arguments. The
  prompt is the issue title (cut to 500 characters) and body (20,000) between `untrusted_issue`
  delimiters. A run is bounded by `AGENT_TIMEOUT_MS` (30 minutes). `claude-stream-parser.ts` turns
  `Read`, `Glob` and `Grep` calls into `file_inspected` steps and `Edit` and `Write` into
  `edit_prepared`, with `payload.source = "agent_observed"`; any other tool use, `Bash` included, is
  not a step. A step message is at most `STEP_MESSAGE_MAX_LENGTH` (500) characters. The flags and
  the stream parser were built from documentation and a fake container: none of this has run against
  the real image yet (see
  [Manual acceptance](testing.md#manual-acceptance-headless-agent)).
- **Checks.** A check is a `{ name, command }` from `repos.checks`. The command runs as
  `sh -c <command>` in a new container from the same image, with an empty environment (no API key)
  and `CHECK_TIMEOUT_MS` (10 minutes), then one `check_ran` event with `payload.source = "worker"`.
  The image holds Node, git, pnpm and Claude Code and nothing else, and the container has network
  access, so a check that needs more fails like any other.
- **The patch and the two gates.** The export container runs
  `git add -A && git diff --cached --binary <base>` and prints the result as base64 (capped at
  `EXPORT_PATCH_MAX_BYTES`, 32 MiB). An empty patch fails "The agent changed nothing". The worker
  never runs git in the directory the agent wrote to, because the agent can plant hooks and config
  in `.git`. Gate 1 (`git.exportPatchPaths`) over-reports paths from the patch text and refuses on
  any `.github/` one; gate 2 (`git.changedPaths`) lists what the commit really changed. Both fail
  the run with "The agent changed files under .github/". The App has no Workflows permission either.
- **Git is hardened.** Every host git call runs with `core.hooksPath=/dev/null`,
  `core.fsmonitor=false`, an empty `credential.helper`, `GIT_CONFIG_GLOBAL=/dev/null` and no
  inherited `GIT_DIR`-style variables; the token header goes in through the environment, never
  argv; failures say the subcommand and the exit status, never git's output, which can carry the
  token header.
- **Publish is fenced.** Before the push and again before the pull request the run renews its
  lease and checks its signal (`clearToPublish`), so a worker that lost its lease or was told to
  stop does not publish. A failed push or PR leaves the pushed branch on GitHub.
- **Failure messages.** The timeline carries only these (`entities/run-failures.ts`), and a check's
  `<name>` comes from the repo's own configuration:

| Message                                      | When                                                            |
| -------------------------------------------- | --------------------------------------------------------------- |
| `No checks configured for this repo`         | the repo has no checks, before any work                         |
| `Could not clone the repository`             | workspace, token, default branch, clone or branch cut failed    |
| `The agent hit its time or turn limit`       | the container ran out of time or turns                          |
| `The agent stopped with an error`            | the container exited with an error or the agent threw           |
| `Check "<name>" failed (exit <n>)`           | a check exited non-zero                                         |
| `Check "<name>" timed out`                   | a check passed `CHECK_TIMEOUT_MS`                               |
| `Check "<name>" could not run`               | a check's container could not start, or ended with no exit code |
| `The agent changed nothing`                  | the exported patch or the commit is empty                       |
| `The agent changed files under .github/`     | gate 1 or gate 2                                                |
| `Publishing to GitHub failed`                | export, commit, push, pull request or review request failed     |
| `The worker stopped before the run finished` | the lease sweep ([Lease and sweep](#lease-and-sweep))           |
| `Stopped by the operator`                    | the worker was signalled ([Signals](#signals))                  |

A passing check records `Check "<name>" passed`.

- **Errors go to the log.** Each attempt that fails passes its error to `reportError`, which
  writes it to the redacted run log and the logger, never to the timeline.
- **The run log.** `<FACTORY_WORKSPACES_DIR>/run-<id>/run.log`, mode 0600 in a 0700 directory. It
  records the agent's stream lines, container stderr (prefixed `[stderr] `) and the errors above.
  Every line goes through `redact` (`entities/redaction.ts`) first: the known secrets, the
  installation tokens as they are minted, and the patterns `sk-ant-…`, `gh[pousr]_…` and
  `github_pat_…` become `[REDACTED]`. The log is best effort: an I/O error is swallowed and the run
  goes on.
- **Outcome.** The run ends at `review`, not `done`. The ticket reaches Done or Failed when
  `pull_request.closed` arrives (see [The outcome](#github-intake)).

## Lease and sweep

A headless run belongs to the worker that claimed it only while it keeps proving it is alive.

- **The lease.** `runs.heartbeat_at` is stamped at claim. A heartbeat renews it every
  `RUN_HEARTBEAT_INTERVAL_MS` (30 s) with one fenced `UPDATE` that uses `clock_timestamp()` and a
  `RUN_RENEW_QUERY_TIMEOUT_MS` (10 s) query timeout. The lease is `RUN_LEASE_MS` (120 s), four
  missed beats.
- **Fenced writes.** After the claim, every run write is
  `WHERE id = ? AND status = 'running' AND worker_id = ?`: `renewLease`, `recordWorkspace`,
  `recordBranch`, `recordPullRequest` and `finishFenced`. No row means the lease is lost: the
  write returns null, and the worker stops without recording anything, because whoever took the run
  away already did. A database error is never read as a lost lease; a renewal that throws or times
  out is logged and retried on the next beat.
- **The sweep.** `sweepExpiredRuns` (`run-lease-manager.ts`) runs once when a headless worker
  starts and then every `RUN_LEASE_SWEEP_INTERVAL_MS` (60 s), never stacking. In one transaction it
  selects `running` runs of `claude-headless` whose `heartbeat_at` is older than the lease
  (`FOR UPDATE SKIP LOCKED`, so two sweepers never take the same run), sets each `failed`, and
  records `run_finished` with `The worker stopped before the run finished`, moving the ticket to
  `failed`. The actor is the sweeping worker. Only `claude-headless` runs are swept, so simulated
  and external `claude-code` runs never are, and a null `heartbeat_at` never expires.
- **Lock order.** The sweep takes the run row, then the ticket row. `recordStep` writes in its own
  transaction and never beside a run write, so a step cannot deadlock with the sweep.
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
older than that, never following symlinks. `runs.log_path` is not cleared, so a ticket page whose
log was removed still offers "View log", which then answers 404.

## Trust boundaries

Issue text is written by anyone the repo's allowlist admits and read by an agent that can run shell
commands, so the design assumes the agent's output is hostile.

- **The agent holds one secret.** It gets the Anthropic key and the checkout. It never gets the
  GitHub token: clone, push and the API calls happen on the host. Its container is on the default
  bridge network with `Bash` allowed, so use a dedicated key with a low spend limit.
- **Nothing the agent wrote reaches the timeline.** Messages are fixed (`RUN_FAILURES`, the PR
  number, a check's configured name). Everything else goes to the redacted run log.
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

- **A worker killed with SIGKILL leaves its container running.** Only the worker's `docker kill`
  stops one, so it runs until `claude` exits, bounded by `AGENT_MAX_TURNS`. The sweep fails the run
  after the lease; it does not touch the container or the workspace.
- **A git timeout reads `git <subcommand> failed: SIGKILL`** in the log, and killing git does not
  kill the processes it started.
- **`runs.pull_request_number` has no index**; the outcome lookup scans it. Fine at this scale.
- **The default branch is fetched from GitHub on every run**, because nothing stores
  `repos.default_branch`.

## The agent seam

```ts
type CodingAgent = {
  name: string;
  simulated: boolean;
  workTicket: (input: {
    ticket;
    workspacePath: string | null;
    signal: AbortSignal;
    writeLog: (line: string) => void;
    reportStep;
  }) => Promise<AgentOutcome>;
};
```

`worker-runtime.ts` picks the agent from `AGENT` through `WIRINGS`: `simulated` or
`claude-headless`. `worker-manager` runs the simulated one: it records each reported step as an
event, then the outcome, and passes it no workspace, a signal that is never aborted and a no-op
`writeLog`. The headless agent is run by `pipeline-manager`, which owns the workspace and the
signal and reports the steps itself. A new agent implements this type and registers in `WIRINGS`;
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

The badge is computed on the server (`board-mediator.ts`); the web renders it and never infers it.
An external agent's run shows the chip, never SIMULATED, and its events show "reported by agent":
the label says the agent reported the step, not that the factory verified it. Both live in
`RunBadge` and `ReportedByAgentLabel`.
