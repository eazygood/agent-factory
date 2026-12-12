# Database

Postgres, accessed through knex and `pg`. Five tables. No ORM.

## Schema

```mermaid
erDiagram
    repos ||--o{ tickets : has
    tickets ||--o{ runs : has
    tickets ||--o{ events : has
    runs ||--o{ events : "may have"

    repos {
        serial id PK
        bigint github_id UK "GitHub's id, the identity"
        varchar owner
        varchar name
        varchar status "connected | disconnected"
        bigint installation_id "nullable, the GitHub App installation"
        varchar default_branch "nullable"
        text_array allowed_senders "default empty"
        jsonb checks "default empty array"
        jsonb mcp_servers "default empty array"
        timestamptz created_at
        timestamptz updated_at
    }
    tickets {
        serial id PK
        int repo_id FK
        int issue_number "UK with repo_id, positive"
        varchar title
        text body "nullable"
        text_array labels
        varchar stage "queued | in_progress | review | done | failed"
        timestamptz created_at
        timestamptz updated_at
    }
    runs {
        serial id PK
        int ticket_id FK
        varchar status "queued | running | succeeded | failed"
        varchar worker_id "nullable until claimed"
        varchar agent "set at intake for a reserved run, else at claim"
        varchar branch "nullable"
        int pull_request_number "nullable"
        text pull_request_url "nullable"
        text workspace_path "nullable"
        text log_path "nullable"
        timestamptz claimed_at
        timestamptz heartbeat_at "nullable, the headless worker's lease"
        timestamptz finished_at
        timestamptz created_at
    }
    events {
        bigserial id PK
        int ticket_id FK
        int run_id FK "nullable"
        varchar actor
        varchar type
        text message
        boolean simulated
        jsonb payload "nullable"
        timestamptz created_at "clock_timestamp()"
    }
    deliveries {
        serial id PK
        varchar delivery_id UK "GitHub's X-GitHub-Delivery"
        varchar event
        varchar action "nullable"
        timestamptz received_at
    }
```

`deliveries` has no foreign key: it records that a webhook delivery was received, not what became of it.

The new `repos` columns are the factory's own settings, never read from the target repo, so a PR
cannot change them. `installation_id`, `status` and `allowed_senders` are written when an
installation event connects or disconnects a repo (the owner's login is added to the allowlist
once, and anything already allowed stays). `allowed_senders` and `checks` are edited by
`PATCH /api/repos/:repoId/config`, which `pnpm repo:configure` calls; logins are stored lowercased
and `checks` is replaced whole. `default_branch` and `mcp_servers` have no writer yet; the
headless run reads `default_branch` when it is set and asks GitHub when it is not. The `runs`
columns `branch`, `pull_request_*`, `workspace_path` and `log_path` are written by the headless
worker, each as a [fenced write](#fenced-writes-and-the-lease).

Three migrations build the schema:

- `apps/api/migrations/20261130000001_create_core_tables.ts` builds `repos`, `tickets`, `runs`
  and `events`.
- `apps/api/migrations/20261210000001_github_intake.ts` adds the milestone 2 columns, creates
  `deliveries`, adds the `runs_one_active_per_ticket` index, and replaces three `CHECK`s (below).
- `apps/api/migrations/20261211000001_run_lease.ts` adds `runs.heartbeat_at` and the
  `runs_running_heartbeat` index. It adds no event type and no other column.

Enumerated columns are `varchar` with a `CHECK ... IN (...)`, not Postgres enums, so a new value is
a constraint change rather than a type change. The GitHub intake migration widens
`repos.status` (adds `disconnected`), `tickets.stage` (adds `review`) and `events.type` (adds
`pull_request_opened`, `pull_request_merged`, `pull_request_closed`). It drops and re-adds each
check under its Postgres default name, `<table>_<column>_check`. The order of the values in
`packages/contracts/src/workflow.ts` matches the checks as the latest migration leaves them.

## Why each constraint exists

| Constraint                                                                        | Why                                                                                                                                                                                      |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repos.github_id` unique                                                          | GitHub renames repos but never reuses the id; the upsert keeps `owner` and `name` current.                                                                                               |
| `tickets (repo_id, issue_number)` unique                                          | The dedupe. The insert uses `ON CONFLICT DO NOTHING`; no code reads first, so concurrent intake is safe.                                                                                 |
| `runs_queued_index` partial on `status = 'queued'`                                | The worker claims the oldest queued run in `(created_at, id)` order; the index holds only those rows.                                                                                    |
| `FOR UPDATE SKIP LOCKED` in the claim                                             | Concurrent workers each take a different queued run; none blocks, none double-claims. The same subquery skips runs of a repo that is not `connected`.                                    |
| `runs_running_heartbeat` partial on `status = 'running'`, `(agent, heartbeat_at)` | The lease sweep reads only running runs, by agent and by how stale the heartbeat is.                                                                                                     |
| `runs_one_active_per_ticket` unique partial                                       | A ticket has at most one `queued` or `running` run, so a redelivered webhook or a racing worker cannot queue a second. Finished runs do not count, so a ticket can run again. See below. |
| `deliveries.delivery_id` unique                                                   | GitHub redelivers with the same id; the insert's unique violation, not a read, tells a duplicate from a new delivery.                                                                    |
| `events.created_at` default `clock_timestamp()`                                   | `now()` is fixed for a whole transaction and would tie every event in it, leaving order to `id` alone.                                                                                   |
| `events (ticket_id, created_at, id)` index                                        | Timeline order is `created_at, id`; the index serves it.                                                                                                                                 |
| `ON DELETE CASCADE` on every foreign key                                          | A ticket's runs and events go with it.                                                                                                                                                   |

Every time column is `timestamptz`. `pg` parses it into a correct JS `Date`.

### Why `runs_one_active_per_ticket` decides

A label can arrive twice at once (removed and re-added, or a redelivery racing the first delivery).
Reading the ticket's runs and then inserting would let both see none. Instead
`run-repository.createOneIfNoneActive` inserts with
`ON CONFLICT (ticket_id) WHERE status IN ('queued', 'running') DO NOTHING RETURNING *`: the index
settles the race, and no row back means one is already active. The ticket's stage, read first,
only picks the message recorded for the loser. The index does not cover `succeeded` or `failed`
runs, so a failed ticket can be queued again.

### Fenced writes and the lease

`runs.heartbeat_at` is set by every claim (`clock_timestamp()`) and renewed only by the headless
worker.
After the claim, the worker writes its run only through statements that end in
`WHERE id = ? AND status = 'running' AND worker_id = ?`: no row back means the run is no longer
its own. That is how a worker that was only slow learns the sweep failed its run, and why a stale
writer can never reopen it. The sweep selects
`status = 'running' AND agent = ? AND heartbeat_at < clock_timestamp() - lease` with
`FOR UPDATE SKIP LOCKED`, so two sweepers never take the same run. Only `claude-headless` runs are
selected, so a simulated or external run, which never renews, is never swept; a NULL `heartbeat_at`
(a run claimed before the migration) never expires. It fails the run first and records the event second:
run row, then ticket row, the order every run-ending write uses. Details in
[`architecture.md`](architecture.md#lease-and-sweep).

The outcome webhook finds a run by the repo's `github_id` and `runs.pull_request_number`, joining
through the ticket, newest run first. Nothing indexes `pull_request_number`: a known limit, harmless
while a repo has few runs.

## Append-only events

`event-repository.ts` exposes `createOne`, `findMany` and `findLatestByTicketIds`: no update, no
delete. The timeline is the audit trail; correcting it means appending an event. Write events
through `timeline-manager.recordEvent`, which also bumps the ticket.

## `int8` comes back as a string

`pg` returns `bigint` (`events.id`, `repos.github_id`, `repos.installation_id`) and `count()` as
strings. Convert with
`Number()` in the repository's `reverseTransform` and in test helpers.

## Transactions

`withTransaction` in `adapters/postgres-adapter.ts` is the only place a transaction opens. A manager
opens it and passes the executor (`DbExecutor`: a `Knex` or a `Knex.Transaction`) to repositories.
Repositories never open one. The isolation level is Postgres's default, `READ COMMITTED`, which the
intake dedupe relies on.

## Migrations

```bash
pnpm db:make <name>   # new file in apps/api/migrations
pnpm db:migrate       # apply, via apps/api/src/migrate.ts
```

- Write migrations with literals, never imported constants: a migration is a frozen record of the
  schema at one point in time.
- An applied migration is never edited. Add a new one.
- A `down` that narrows a `CHECK` first moves the rows that hold a value the old check lacks
  (`review` back to `in_progress`, `disconnected` to `connected`) and deletes the
  `pull_request_*` events, or the narrower check would fail. Every integration suite starts by
  rolling back, so this runs often.
- After pulling a branch with a new migration, run `pnpm db:migrate` against the dev database. A
  worker on the old schema fails at its first claim: `heartbeat_at` does not exist.
- The dev database is `agent_factory`; `docker/postgres/01-create-test-database.sql` creates
  `agent_factory_test` on first boot of the volume. Connection strings come from `DATABASE_URL`
  (default `postgres://agent_factory:agent_factory@127.0.0.1:5432/agent_factory`).
- If the volume already existed before the init script, create the test database by hand or run
  `docker compose down -v` (this deletes the dev data).
