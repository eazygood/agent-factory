# Architecture

## Overview

One pnpm monorepo, four runtime pieces: the Fastify API, one or more workers, the React
dashboard, and Postgres. The API and the workers never talk to each other; Postgres is the queue.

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
        AGENT["CodingAgent: simulated"]
    end

    CLI["cli/: pnpm intake:sample"]
    GH["GitHub, via smee.io: pnpm smee"]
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
    MAN --> REPO --> DB
```

`pnpm dev` runs the API and the Vite dev server together; Vite proxies `/api` to the API. The
CLI reaches the API over HTTP, as GitHub's webhook does (through `pnpm smee`, see
[GitHub intake](#github-intake)), and so does a Claude Code session running the `/factory` skill
(see [External agents](#external-agents)). The worker is its own process with its own pool.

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

¹ `worker/worker-runtime.ts` is a composition root: it builds the pool and the agent, so it is
exempt, as `app.ts` is for the server.
² The one exception is `withTransaction` from `postgres-adapter`: a manager owns the transaction
boundary, opens it, and hands the executor down.

### Entity and orchestrating managers

- **Entity managers** (`repo-`, `ticket-`, `run-`, `event-`, `delivery-manager`) own one table and
  call only its repository. Lint pins each to its own repository.
- **`timeline-manager`** is the one way an event is written: `recordEvent` inserts the event and
  bumps the ticket's `updated_at`, moving its stage when the event changes it, so the board never
  lags the timeline.
- **Orchestrating managers** (`intake-`, `worker-`, `external-run-`, `board-`, `github-intake-`,
  `github-installation-`, `github-trigger-`, `github-trigger-queue-manager`) own no table. They call
  entity managers, and open the transaction where several writes must land together.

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
            W->>G: workTicket({ ticket, reportStep })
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
- **Claim.** One `UPDATE` with `FOR UPDATE SKIP LOCKED` picks the oldest queued run. Concurrent
  workers each take a different run; none waits and none takes one twice.
- **In flight.** SIGINT or SIGTERM aborts the idle sleep only. A run already working reaches its
  final state first, then the worker logs `stopped` and exits. A repeated signal is ignored, since
  `pnpm` forwards Ctrl-C and the worker receives SIGINT twice. Only SIGKILL ends a run in flight
  early, and it can leave the run `running`.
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
  nobody has taken it.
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
- **No auth, no sweep.** The API trusts anyone who can reach it, as the intake does. A session
  that dies leaves its run `running`; nothing times it out, retries it or cancels it.

## GitHub intake

GitHub is a third intake source beside the CLI and the skill: a signed webhook turns a `factory`
label into a queued ticket. Nothing works those tickets yet (see
[Reserved agent name](#reserved-agent-name)), and the server makes no call to GitHub.

```mermaid
sequenceDiagram
    participant S as smee.io, via pnpm smee
    participant P as webhook plugin
    participant M as github-intake-manager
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
        M->>DB: same tx: connect, disconnect or trigger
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
  set in the shell wins. `.env.example` lists every GitHub intake variable, including the
  worker-side ones a later PR uses.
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
  `installation_removed`, `issue_labeled`, or `ignored` for any event and action it has no schema
  for. A handled event whose payload fails its schema throws `InvalidWebhookPayloadError` (400)
  before the transaction opens, so no delivery row is stored and GitHub's redelivery after a fix
  is processed. The message names the failing path and never quotes payload text, because the body
  is untrusted. Issue text GitHub allows but the columns do not is cleaned, not refused: NUL
  removed, title cut to 256 characters, body to `ISSUE_BODY_SNAPSHOT_MAX_LENGTH` (60,000), the
  first 100 labels kept. Logins and repo names must match GitHub's own patterns
  (`routes/schemas/github-names.ts`), which is why a login with an underscore is a 400.
- **Delivery, then dispatch.** The mediator hands the delivery to `github-intake-manager`, which
  opens one transaction. `delivery-manager.createOne` inserts the delivery id with
  `ON CONFLICT DO NOTHING`; no row means a redelivery, answered `{ duplicate: true }` with nothing
  else done. The unique constraint decides, never a read. A crash rolls the delivery row back with
  the work, so GitHub's redelivery is processed normally. The dispatch `switch` has no default:
  a new webhook kind is a compile error until it is handled or ignored.

| Webhook kind                                                | Handler                                       | Effect                                                                                                                                       |
| ----------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `installation.created`, `installation_repositories.added`   | `github-installation-manager.connectRepos`    | Only if the account login is `FACTORY_GITHUB_OWNER`: upsert each repo by `github_id` as `connected`, set `installation_id`, allow the owner. |
| `installation.deleted`, `installation_repositories.removed` | `github-installation-manager.disconnectRepos` | `disconnected` for the repos tied to that installation (all of them for `deleted`). Not gated on the owner.                                  |
| `issues.labeled`                                            | `github-trigger-manager.triggerFromLabel`     | The trigger below.                                                                                                                           |
| `ping` and every other event                                | none                                          | 200 `ignored`; the delivery row is still stored.                                                                                             |

- **The trigger.** `triggerFromLabel` compares the label (case-insensitively) with
  `FACTORY_LABEL`, then needs the repo to exist and be `connected`, the sender (lowercased) to be in
  `repos.allowed_senders`, and fewer than `MAX_RUNS_PER_REPO_PER_DAY` (20) runs created for the
  repo in the last 24 hours. Any other label is 200 `ignored` without a log line; each of the other
  refusals is 200 `ignored`, logs `{ deliveryId, event, action, repo, issue, sender, reason }`, and
  writes no ticket and no event, so a stranger cannot make cards appear. The cap is counted before the insert, so a race can exceed it. `queueTicket` in
  `github-trigger-queue-manager` then inserts the ticket with `ON CONFLICT DO NOTHING`:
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

- **Managers.** `github-intake-manager`, `github-installation-manager`, `github-trigger-manager`
  and `github-trigger-queue-manager` are orchestrating: they own no table and import only managers
  and `withTransaction`. `delivery-manager` is an entity manager for `deliveries`, pinned to
  `delivery-repository` in `eslint.boundaries.mjs`. The route calls `github-webhook-mediator`,
  which only forwards to `github-intake-manager`.
- **Repo config.** `PATCH /api/repos/:repoId/config` (`routes/repo-routes.ts`, through
  `repo-config-mediator` and `repo-manager`) edits a repo's allowlist and its check commands. It is
  what `pnpm repo:configure` calls, after looking the repo id up in `GET /api/repos`. Logins are
  stored lowercased. The allowlist takes plain logins only: a bot sender (`app[bot]`) parses, but can
  never be on the allowlist, so its labels are ignored.
- **Reserved agent name.** `HEADLESS_AGENT_NAME` (`claude-headless`, `entities/coding-agent.ts`)
  is reserved like `simulated`: `AgentNameSchema` refuses it on intake and on a `/factory` claim,
  so only a signed webhook can queue a run for it. The simulated worker's claim sees only
  unreserved runs and runs reserved for its own name, so it never takes one. Until a headless
  worker exists, a ticket queued by a label stays Queued.
- **Stored states with no writer yet.** `tickets.stage = review`, the three `pull_request_*` event
  types, `runs.branch`, `runs.pull_request_*`, `runs.workspace_path`, `runs.log_path`,
  `repos.default_branch` and `repos.mcp_servers` exist in the schema, and the board shows a Review
  column, but nothing writes them. A relabel of a ticket in review is already answered with
  `duplicate_ignored`. See [`database.md`](database.md).

## The agent seam

```ts
type CodingAgent = {
  name: string;
  simulated: boolean;
  workTicket: (input: { ticket; reportStep }) => Promise<AgentOutcome>;
};
```

`worker-runtime.ts` picks the agent from `AGENT` (only `simulated` exists). `worker-manager` runs
whatever it is given: it records each reported step as an event, then the outcome. A real agent
implements this type and registers in `AGENT_FACTORIES`; no manager changes. The simulated agent
inspects a file, prepares an edit and runs a check, sleeping `SIMULATED_STEP_DELAY_MS` between
steps. A ticket labelled `simulate:fail-check` fails its check.

## SIMULATED labelling

Nothing simulated may read as real, and nothing real as simulated.

| Where                          | Source                                                              |
| ------------------------------ | ------------------------------------------------------------------- |
| Card badge                     | the current run's `agent === 'simulated'`                           |
| Card agent chip                | any other non-null `runs.agent`: the name and the run's worker id   |
| Timeline event                 | the stored `events.simulated`                                       |
| "reported by agent" label      | `payload.source === 'agent_reported'`, set only by the server       |
| Intake events                  | always `false` (the intake is real, webhook events included)        |
| `run_claimed`                  | always `false` (the claim is real)                                  |
| Agent steps and `run_finished` | `agent.simulated` (the worker); `false` for an external agent's own |

The badge is computed on the server (`board-mediator.ts`); the web renders it and never infers it.
An external agent's run shows the chip, never SIMULATED, and its events show "reported by agent":
the label says the agent reported the step, not that the factory verified it. Both live in
`RunBadge` and `ReportedByAgentLabel`.
