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
    MAN["Managers"]
    REPO["Repositories"]
    DB[("Postgres")]

    UI -->|"REST /api, polled"| R
    CLI -->|"POST /api/intake/issues"| R
    R --> MED --> MAN
    LOOP --> MAN
    LOOP --> AGENT
    MAN --> REPO --> DB
```

`pnpm dev` runs the API and the Vite dev server together; Vite proxies `/api` to the API. The
CLI reaches the API over HTTP, as a future GitHub webhook would. The worker is its own process
with its own pool.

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

- **Entity managers** (`repo-`, `ticket-`, `run-`, `event-manager`) own one table and call only
  its repository. Lint pins each to its own repository.
- **`timeline-manager`** is the one way an event is written: `recordEvent` inserts the event and
  bumps the ticket's `updated_at`, moving its stage when the event changes it, so the board never
  lags the timeline.
- **Orchestrating managers** (`intake-`, `worker-`, `board-manager`) own no table. They call
  entity managers, and open the transaction where several writes must land together.

### Errors

Errors bubble to the one handler in `routes/error-handlers/error-handler.ts`, which maps them to
the `{ error: { code, message } }` envelope from `packages/contracts/src/errors.ts`. Routes never
catch.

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
  final state first, then the worker logs `stopped` and exits. Ctrl-C through `pnpm worker` does
  not get this far: the process ends without logging `stopped`, so a run in flight may be left
  `running`. Run the worker with `node` directly, or send SIGTERM.
- **Failure.** An agent that throws fails the run with a fixed message; the error text goes to the
  log, not the timeline.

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

| Where                          | Source                                    |
| ------------------------------ | ----------------------------------------- |
| Card badge                     | the current run's `agent === 'simulated'` |
| Timeline event                 | the stored `events.simulated`             |
| Intake events                  | always `false` (the intake is real)       |
| `run_claimed`                  | always `false` (the claim is real)        |
| Agent steps and `run_finished` | `agent.simulated`                         |

The badge is computed on the server (`board-mediator.ts`); the web renders it and never infers it.
