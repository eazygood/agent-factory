# Database

Postgres, accessed through knex and `pg`. Four tables. No ORM.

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
        varchar status "connected"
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
        varchar stage "queued | in_progress | done | failed"
        timestamptz created_at
        timestamptz updated_at
    }
    runs {
        serial id PK
        int ticket_id FK
        varchar status "queued | running | succeeded | failed"
        varchar worker_id "nullable until claimed"
        varchar agent "set at intake for a reserved run, else at claim"
        timestamptz claimed_at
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
```

One migration, `apps/api/migrations/20261130000001_create_core_tables.ts`, builds all four.
Enumerated columns are `varchar` with a `CHECK ... IN (...)`, not Postgres enums, so a new value is
a constraint change rather than a type change.

## Why each constraint exists

| Constraint                                         | Why                                                                                                      |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `repos.github_id` unique                           | GitHub renames repos but never reuses the id; the upsert keeps `owner` and `name` current.               |
| `tickets (repo_id, issue_number)` unique           | The dedupe. The insert uses `ON CONFLICT DO NOTHING`; no code reads first, so concurrent intake is safe. |
| `runs_queued_index` partial on `status = 'queued'` | The worker claims the oldest queued run in `(created_at, id)` order; the index holds only those rows.    |
| `FOR UPDATE SKIP LOCKED` in the claim              | Concurrent workers each take a different queued run; none blocks, none double-claims.                    |
| `events.created_at` default `clock_timestamp()`    | `now()` is fixed for a whole transaction and would tie every event in it, leaving order to `id` alone.   |
| `events (ticket_id, created_at, id)` index         | Timeline order is `created_at, id`; the index serves it.                                                 |
| `ON DELETE CASCADE` on every foreign key           | A ticket's runs and events go with it.                                                                   |

Every time column is `timestamptz`. `pg` parses it into a correct JS `Date`.

## Append-only events

`event-repository.ts` exposes `createOne`, `findMany` and `findLatestByTicketIds`: no update, no
delete. The timeline is the audit trail; correcting it means appending an event. Write events
through `timeline-manager.recordEvent`, which also bumps the ticket.

## `int8` comes back as a string

`pg` returns `bigint` (`events.id`, `repos.github_id`) and `count()` as strings. Convert with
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
- The dev database is `agent_factory`; `docker/postgres/01-create-test-database.sql` creates
  `agent_factory_test` on first boot of the volume. Connection strings come from `DATABASE_URL`
  (default `postgres://agent_factory:agent_factory@127.0.0.1:5432/agent_factory`).
- If the volume already existed before the init script, create the test database by hand or run
  `docker compose down -v` (this deletes the dev data).
