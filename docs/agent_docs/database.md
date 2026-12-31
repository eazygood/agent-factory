# Database

Postgres, accessed through knex and `pg`. Nine tables. No ORM.

## Schema

```mermaid
erDiagram
    repos ||--o{ tickets : has
    tickets ||--o{ runs : has
    tickets ||--o{ events : has
    runs ||--o{ events : "may have"
    repos ||--o{ telegram_drafts : has
    repos |o--o| telegram_state : "selected repo"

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
        decimal run_cap "nullable, null means the default (see Budgets)"
        decimal monthly_budget "nullable, null means the default"
        char7 budget_month "nullable, UTC YYYY-MM the two counters belong to"
        decimal budget_spent "default 0, settled charges this month"
        decimal budget_reserved "default 0, open reservations this month"
        char3 currency "default USD, the currency of every amount on the row"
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
        varchar stage "queued | in_progress | review | done | failed | closed"
        boolean has_merge_conflicts "default false, true only while in review"
        boolean has_failed_checks "default false, not written yet"
        boolean issue_closed "default false, not written yet"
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
        bigint review_id "nullable, the review a run answers"
        text reviewed_commit "nullable, set with review_id"
        boolean resolves_conflicts "a conflict run, never with review_id"
        boolean fixes_checks "a check fix run, not written yet"
        text check_findings "nullable, only with fixes_checks, not written yet"
        text pull_request_url "nullable"
        text workspace_path "nullable"
        text log_path "nullable"
        timestamptz claimed_at
        timestamptz heartbeat_at "nullable, the headless worker's lease"
        timestamptz finished_at
        timestamptz created_at
        bigint input_tokens "nullable, the usage columns (see Usage on runs)"
        bigint output_tokens "nullable"
        bigint cache_write_5m_tokens "nullable"
        bigint cache_write_1h_tokens "nullable"
        bigint cache_read_tokens "nullable"
        int model_calls "nullable"
        int unknown_calls "nullable, calls whose usage could not be read"
        text_array models "nullable"
        decimal cost "nullable, null once a model has no price"
        varchar billing "nullable, api_key | subscription"
        timestamptz agent_started_at "nullable"
        timestamptz usage_updated_at "nullable"
        timestamptz usage_final_at "nullable"
        int sessions_started "default 0, agent sessions begun over every claim"
        int claim_count "default 0, how many times a worker claimed the run"
        text_array pushed_commits "default empty, append-only"
        boolean usage_incomplete "default false"
        text trace_id "nullable, 32 hex digits, the first traced claim sets it"
        decimal run_cap "nullable, the cap snapshotted at the first reservation"
        decimal budget_charged "default 0, the sum of settled charges"
        decimal budget_reserved "nullable, the open reservation, null means none"
        char7 budget_reserved_month "nullable, the month the reservation came from"
        text budget_limited_by "nullable, run_cap | repo_budget"
        char3 currency "default USD, copied from the repo with the cap"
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
    telegram_updates {
        bigint update_id PK "Telegram's update_id"
        timestamptz received_at
    }
    telegram_drafts {
        serial id PK
        int repo_id FK
        text title
        text body
        text status "pending | creating | created | cancelled"
        int issue_number "nullable, set once the issue exists"
        timestamptz build_started_at "nullable, set once Start build is pressed"
        timestamptz created_at
        timestamptz updated_at
    }
    telegram_state {
        smallint id PK "always 1"
        int selected_repo_id FK "nullable, the /repo choice"
        bigint notified_event_id "nullable, no foreign key"
        timestamptz updated_at
    }
    network_requests {
        bigint id PK
        int run_id FK "unique with host"
        int ticket_id FK
        text host
        text status "pending, allowed, denied"
        text decided_by "nullable"
        timestamptz decided_at "nullable"
        timestamptz created_at
    }
```

`deliveries` has no foreign key: it records that a webhook delivery was received, not what became of it.
`telegram_updates` has none either, for the same reason: it records that an update was handled. The
three `telegram_*` tables are described in [Telegram tables](#telegram-tables).

The new `repos` columns are the factory's own settings, never read from the target repo, so a PR
cannot change them. `installation_id`, `status` and `allowed_senders` are written when an
installation event connects or disconnects a repo (the owner's login is added to the allowlist
once, and anything already allowed stays). `allowed_senders` and `checks` are edited by
`PATCH /api/repos/:repoId/config`, which `pnpm repo:configure` calls, as are `run_cap` and
`monthly_budget` (null puts a repo back on the default); logins are stored lowercased and
`checks` is replaced whole. `allowed_hosts` (`text[]`, default `{}`) holds the host names a run's
containers may reach on port 443, edited by the same route (`--allow-host`, `--disallow-host`). `default_branch` and `mcp_servers` have no writer yet; the
headless run reads `default_branch` when it is set and asks GitHub when it is not. The `runs`
columns `branch`, `pull_request_*`, `workspace_path` and `log_path` are written by the headless
worker, each as a [fenced write](#fenced-writes-and-the-lease). The four session columns
(`sessions_started`, `claim_count`, `pushed_commits`, `usage_incomplete`) are in
[Sessions on runs](#sessions-on-runs), the usage columns in [their own section](#usage-on-runs) and
`trace_id` in [Trace id on runs](#trace-id-on-runs). The ten budget columns, five on each table, are
in [Budgets on repos and runs](#budgets-on-repos-and-runs).

`tickets.has_merge_conflicts` is a fact about the pull request the ticket is in review with, so
only a ticket in `review` can have it. The worker sets and clears it with one conditional `UPDATE`
(`updateOneMergeConflicts`: `stage = 'review' AND has_merge_conflicts <> ?`), and the rows changed
say whether this caller flipped it, which is what lets exactly one worker write the event. Any
other write that sets a stage clears it, so a ticket that leaves review never keeps a stale flag
(see [Merge conflicts](architecture.md#merge-conflicts-on-open-pull-requests)).

Seventeen migrations build the schema:

- `apps/api/migrations/20261130000001_create_core_tables.ts` builds `repos`, `tickets`, `runs`
  and `events`.
- `apps/api/migrations/20261210000001_github_intake.ts` adds the milestone 2 columns, creates
  `deliveries`, adds the `runs_one_active_per_ticket` index, and replaces three `CHECK`s (below).
- `apps/api/migrations/20261211000001_run_lease.ts` adds `runs.heartbeat_at` and the
  `runs_running_heartbeat` index. It adds no event type and no other column.
- `apps/api/migrations/20261214000001_run_usage.ts` adds the thirteen nullable usage columns to
  `runs`, [below](#usage-on-runs). It adds no index, no event type and no table.
- `apps/api/migrations/20261216000001_run_sessions.ts` adds the four session columns to `runs`
  ([below](#sessions-on-runs)). All are `NOT NULL` with defaults, so every existing run reads as one
  that never started a session. It adds no index, no event type and no table.
- `apps/api/migrations/20261216000002_event_types.ts` widens the `events.type` check with the five
  types the repair loop writes (below). It adds no column. Its `down` refuses, naming the count,
  while any event of those types exists: events are history, so it never deletes them.
- `apps/api/migrations/20261217000001_merge_conflicts.ts` adds `tickets.has_merge_conflicts`
  (`NOT NULL`, default `false`, so no backfill) and widens the `events.type` check with
  `pull_request_conflicted` and `pull_request_conflicts_cleared`. Its `down` refuses, naming the
  count, while any event of those two types exists.
- `apps/api/migrations/20261217000002_run_trace_id.ts` adds the nullable `runs.trace_id` and its
  format `CHECK` ([below](#trace-id-on-runs)). It adds no index, no event type and no table, and
  needs no backfill.
- `apps/api/migrations/20261218000001_budgets.ts` adds five budget columns to `repos` and five to
  `runs`, with nine `CHECK`s ([below](#budgets-on-repos-and-runs)). The counters are `NOT NULL` with
  defaults and the caps and the reservation are nullable, so no backfill is needed: every repo starts
  with nothing spent and every run with nothing charged and no open reservation. It adds no index,
  no event type and no table. Its `down` drops the columns, and the checks with them.
- `apps/api/migrations/20261219000001_telegram.ts` creates `telegram_updates`, `telegram_drafts` and
  `telegram_state` and seeds the one `telegram_state` row ([below](#telegram-tables)). It adds no
  column to an existing table and no event type. Its `down` drops the three tables.
- `apps/api/migrations/20261222000001_allowed_hosts.ts` adds `repos.allowed_hosts` (`text[]`,
  `NOT NULL`, default `{}`).
- `apps/api/migrations/20261222000002_network_requests.ts` creates `network_requests`: one row per
  host a run was refused and asks the owner about, `UNIQUE (run_id, host)`, decided once
  (`pending` to `allowed` or `denied`). A run records at most 3; the insert counts under an advisory
  lock on the run, so refusals that arrive together cannot pass the cap.
- `apps/api/migrations/20261222000003_host_event_types.ts` widens the `events.type` check with
  `host_refused` and `host_decided`. Its `down` refuses while any event of those types exists.
- `apps/api/migrations/20261226000001_request_changes.ts` adds the nullable `runs.review_id`
  (`bigint`) and `runs.reviewed_commit` (`text`) for [Request changes](architecture.md#request-changes),
  with a `CHECK` that both are set or both null. It needs no backfill and adds no event type.
- `apps/api/migrations/20261227000001_close_ticket.ts` adds `tickets.issue_closed` (`NOT NULL`,
  default `false`, so no backfill), and widens the `tickets.stage` check with `closed` and the
  `events.type` check with `ticket_closed` and `ticket_reopened`. No code writes any of them yet, so
  the lists in `workflow.ts` do not have the new values. Its `down` refuses, naming the counts, while
  a ticket is closed or an event of those types exists.
- `apps/api/migrations/20261227000002_resolve_conflicts.ts` adds `runs.resolves_conflicts`
  (`boolean`, default `false`), with a `CHECK` that a conflict run answers no review.
- `apps/api/migrations/20261229000001_failed_checks.ts` adds `tickets.has_failed_checks` and
  `runs.fixes_checks` (both `NOT NULL`, default `false`, so no backfill) and the nullable
  `runs.check_findings`, the agent's redacted explanation of the failure. It widens
  `runs_one_round_kind` to the third kind of round and the `events.type` check with
  `pull_request_checks_failed` and `pull_request_checks_passed`. No code writes any of them yet, so
  `workflow.ts` does not have the new types. Its `down` refuses while an event of those types exists.

Enumerated columns are `varchar` with a `CHECK ... IN (...)`, not Postgres enums, so a new value is
a constraint change rather than a type change. The GitHub intake migration widens
`repos.status` (adds `disconnected`), `tickets.stage` (adds `review`) and `events.type` (adds
`pull_request_opened`, `pull_request_merged`, `pull_request_closed`). It drops and re-adds each
check under its Postgres default name, `<table>_<column>_check`. The event types migration widens
`events.type` once more, with `agent_session_started`, `agent_session_ended`, `run_requeued`,
`pull_request_updated` and `pull_request_reopened`, the same way, and the merge conflicts
migration adds `pull_request_conflicted` and `pull_request_conflicts_cleared`, and the host event
types migration `host_refused` and `host_decided`. The order of the
values in
`packages/contracts/src/workflow.ts` matches the checks as the latest migration leaves them. The one
exception is `telegram_drafts.status`: it is `text` with a `CHECK` that the migration declares with
`checkIn`, and the bot's own zod schema (`entities/telegram-draft.ts`) is its list, since no web
contract reads it.

## Why each constraint exists

| Constraint                                                                                                                                       | Why                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repos.github_id` unique                                                                                                                         | GitHub renames repos but never reuses the id; the upsert keeps `owner` and `name` current.                                                                                                                                                                                 |
| `tickets (repo_id, issue_number)` unique                                                                                                         | The dedupe. The insert uses `ON CONFLICT DO NOTHING`; no code reads first, so concurrent intake is safe.                                                                                                                                                                   |
| `runs_queued_index` partial on `status = 'queued'`                                                                                               | The worker claims the oldest queued run in `(created_at, id)` order; the index holds only those rows.                                                                                                                                                                      |
| `FOR UPDATE SKIP LOCKED` in the claim                                                                                                            | Concurrent workers each take a different queued run; none blocks, none double-claims. The same subquery skips runs of a repo that is not `connected` and runs that used all their sessions (`sessions_started` at 3).                                                      |
| `runs_running_heartbeat` partial on `status = 'running'`, `(agent, heartbeat_at)`                                                                | The lease sweep reads only running runs, by agent and by how stale the heartbeat is.                                                                                                                                                                                       |
| `runs_one_active_per_ticket` unique partial                                                                                                      | A ticket has at most one `queued` or `running` run, so a redelivered webhook or a racing worker cannot queue a second. Finished runs do not count, so a ticket can run again. See below.                                                                                   |
| `deliveries.delivery_id` unique                                                                                                                  | GitHub redelivers with the same id; the insert's unique violation, not a read, tells a duplicate from a new delivery.                                                                                                                                                      |
| `events.created_at` default `clock_timestamp()`                                                                                                  | `now()` is fixed for a whole transaction and would tie every event in it, leaving order to `id` alone.                                                                                                                                                                     |
| `events (ticket_id, created_at, id)` index                                                                                                       | Timeline order is `created_at, id`; the index serves it.                                                                                                                                                                                                                   |
| `ON DELETE CASCADE` on every foreign key                                                                                                         | A ticket's runs and events go with it.                                                                                                                                                                                                                                     |
| `runs.pushed_commits` append-only                                                                                                                | The foreign-commit check treats a commit on the branch as the factory's only if some run of the ticket recorded it. See below.                                                                                                                                             |
| `runs.billing` `CHECK` in `api_key`, `subscription`                                                                                              | The two ways a run can be paid for. `subscription` is allowed so the mode can return without a migration; nothing writes it yet.                                                                                                                                           |
| `repos_run_cap_positive`, `repos_monthly_budget_positive`, `runs_run_cap_positive`                                                               | A cap or budget of 0 or less would refuse every session or read as "no limit" by accident. Null passes: it means the default.                                                                                                                                              |
| `repos_budget_spent_not_negative`, `repos_budget_reserved_not_negative`, `runs_budget_charged_not_negative`, `runs_budget_reserved_not_negative` | A counter below zero would grant budget nobody had. The release clamps the repo's reserved figure at 0 with `GREATEST`, as a backstop against drift; a repeated settle is stopped earlier, because the run's own write matches only while its reservation is open.         |
| `runs_budget_limited_by_check` `CHECK` in `run_cap`, `repo_budget`                                                                               | The two limits a budget stop names. Null passes: no reservation is open.                                                                                                                                                                                                   |
| `repos_currency_supported`, `runs_currency_supported` `CHECK` in `USD`                                                                           | A currency the price table and the formatters do not know would be summed and shown as dollars. Supporting another is a migration that widens these checks, an entry in `PRICE_CURRENCY`'s table and one in the web's `MONEY_FORMATS`; until then the database refuses it. |
| `runs_budget_reservation_complete` `CHECK`                                                                                                       | The reservation's amount, month and limit are all null or all set, so a half-open reservation, which a settle could not release against the right month, cannot be stored.                                                                                                 |
| `runs_trace_id_format` `CHECK` on `trace_id`                                                                                                     | An OpenTelemetry trace id is 32 lowercase hex digits; a bug that wrote another shape fails at the claim instead of building a link that opens nothing. Null passes it: see [Trace id on runs](#trace-id-on-runs).                                                          |
| `runs_review_complete` `CHECK`                                                                                                                   | A review run needs both the review and the commit it looked at; half of the pair cannot be stored.                                                                                                                                                                         |
| `runs_one_round_kind` `CHECK`                                                                                                                    | A run is a review round, a conflict run or a check fix, never two of them.                                                                                                                                                                                                 |
| `runs_check_findings_owner` `CHECK`                                                                                                              | Only a check fix run explains a failed check, so findings on any other run are a bug.                                                                                                                                                                                      |
| `telegram_updates.update_id` primary key                                                                                                         | Telegram can deliver an update twice. The insert's `ON CONFLICT DO NOTHING` says whether this is the first time; no code reads first, so the bot handles an update at most once even if two reads race.                                                                    |
| `telegram_drafts.status` `CHECK` in `pending`, `creating`, `created`, `cancelled`                                                                | The four states of one draft. Each move is a conditional `UPDATE ... WHERE status = <from>`, so of several presses racing for the same move one gets the row back. See [Telegram tables](#telegram-tables).                                                                |
| `telegram_drafts.build_started_at`                                                                                                               | Marks that Start build was pressed. One conditional update sets it, so a second press cannot add the label twice; a refused label clears it so the owner can press again.                                                                                                  |
| `telegram_drafts.repo_id` `ON DELETE CASCADE`                                                                                                    | A draft belongs to one repo and is meaningless without it.                                                                                                                                                                                                                 |
| `telegram_state_single_row` `CHECK (id = 1)`                                                                                                     | The bot has one set of settings and one notification cursor, so the table can hold only one row. The migration seeds it, and the repository writes it as an upsert.                                                                                                        |
| `telegram_state.selected_repo_id` `ON DELETE SET NULL`                                                                                           | Deleting the repo the owner chose leaves "no repo chosen", not a dangling id and not a deleted state row (and so not a lost cursor).                                                                                                                                       |
| `telegram_state.notified_event_id`, no foreign key                                                                                               | It is a position in the event log, not a reference to a row that must stay. Null means the bot never started, `0` means it started with no event yet. See [Telegram tables](#telegram-tables).                                                                             |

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
(a run claimed before the migration) never expires. What the sweep does to a run it selected
depends on the sessions left. Below 3, `requeueExpired` sets `status = 'queued'` and clears
`worker_id`, `heartbeat_at` and `claimed_at`, so any worker can claim the run again. At 3,
`failExpired` fails it. Both carry the guard `status = 'running'` as well as the row lock, and
write nothing more when the run is no longer running. Either way the run row changes first and the
events, which also write the ticket row, second: the order every run-ending write uses. Details in
[`architecture.md`](architecture.md#lease-and-sweep).

The outcome webhook finds a run by the repo's `github_id` and `runs.pull_request_number`, joining
through the ticket, newest run first. A retry reuses the ticket's pull request, so several of its
runs can carry the same number; the newest one wins. Nothing indexes `pull_request_number`: a
known limit, harmless while a repo has few runs.

The session writes are fenced the same way: `incrementSessionsFenced`, `appendPushedCommit` and
`confirmLease` (a heartbeat without the timeout, which a session event is written behind, so a run
the sweep has taken records none). So are the usage writes: `recordAgentStart`, `recordUsage` and
`recordFinalUsage` (see [Usage on runs](#usage-on-runs)), and the budget writes: `snapshotRunCap`,
`recordReservation` and `recordCharge` (see [Budgets on repos and runs](#budgets-on-repos-and-runs)).
A worker whose lease was lost gets null back and stops saving; the totals already written stay, and
the run shows them as `at_least`.

## Sessions on runs

A run is one or more agent sessions (the repair loop, at most `MAX_AGENT_SESSIONS` = 3 in
`packages/contracts/src/workflow.ts`), spread over one or more claims. Four columns keep what must
outlive a worker. All are `NOT NULL` with defaults.

| Column             | Why it exists                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sessions_started` | Sessions begun over every claim of the run. A claim counts the first session it starts; `incrementSessionsFenced` counts each later one and refuses at 3 in the same statement; `releaseSessionFenced` gives a slot back when the budget refuses that session's reserve, so it never ran. It is a column, not worker memory, so a worker that dies does not hand the run a fresh budget. |
| `claim_count`      | How many times a worker claimed the run. The claim adds one, and the number names the claim's directory under the run's workspace (`claim-<n>`).                                                                                                                                                                                                                                         |
| `pushed_commits`   | Every commit sha this run pushed to the branch, as a Postgres `text[]`. See below.                                                                                                                                                                                                                                                                                                       |
| `usage_incomplete` | Set by the sweep when it requeues a run whose session started and never wrote its final usage, so that session's spend is partly lost. It never clears. The usage state reads it first, as `at_least`.                                                                                                                                                                                   |

### Why `pushed_commits` is append-only

Before it pushes, the headless run reads the branch's tip. A tip that no run of the ticket recorded
in `pushed_commits` is a commit someone else put there, and the run stops with the foreign-commits
message instead of building on it or overwriting it. `appendPushedCommit` therefore records a commit
before the push (a push whose answer never came back is still known) and adds it only if it is not
already listed. Nothing removes an entry, and `findPushedCommitsForTicket` reads every run of the
ticket, so a commit stays the factory's after a later run takes over. If entries could leave the
list, the factory would refuse its own history.

## Usage on runs

A headless run records what the model cost on its own `runs` row. Every column is nullable, so a
run that never reached the agent (queued, failed in prepare, simulated, external) has none of them.
The [model proxy](architecture.md#the-model-proxy) meters each call; the pipeline writes the totals.
The columns hold the run's totals over all its sessions, not the last session's.

| Column                                           | Why it exists                                                                                                                                           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent_started_at`                               | Set when the first agent session begins and kept. A run has a usage only if this and `billing` are both set, so it is the test for "the agent started". |
| `billing`                                        | `api_key` or `subscription` (a `CHECK`). The headless worker always writes `api_key`, OpenRouter included; nothing writes `subscription` yet.           |
| `input_tokens`, `output_tokens`                  | Summed over the run's calls, in every session.                                                                                                          |
| `cache_write_5m_tokens`, `cache_write_1h_tokens` | Cache writes by lifetime, because the two are priced differently. A write the reply does not split counts as 1h.                                        |
| `cache_read_tokens`                              | Cache reads, priced lowest.                                                                                                                             |
| `model_calls`                                    | Calls whose usage the meter read.                                                                                                                       |
| `unknown_calls`                                  | Calls that went upstream and answered 2xx, but whose usage could not be read. They add no tokens.                                                       |
| `models`                                         | The distinct model ids seen, normalized (for example `claude-sonnet-5-5`). It shows whether the run stayed on the pinned model.                         |
| `cost`                                           | In the run's `currency`, from the price table in `entities/model-prices.ts`. `decimal(12,6)`. Null means a call used a model with no price.             |
| `usage_updated_at`                               | The last usage write, live or final. Null until the first one.                                                                                          |
| `usage_final_at`                                 | Set by the final write only; each new session clears it. Null means the totals may still change, or the run ended without a final write.                |

The migration is `apps/api/migrations/20261214000001_run_usage.ts`. It uses literals (the billing
modes, the decimal precision and the column names), as every migration does, and its `down` drops
the thirteen columns.

### The writes

Three statements write usage, all through `updateOwned` in
`repositories/run-fenced-update.ts`, so each ends in
`WHERE id = ? AND status = 'running' AND worker_id = ?` like every other write after a claim. No row
back means the lease is lost. The times come from `clock_timestamp()`, the same clock the lease uses.

- `recordAgentStart` runs at the start of every session. In the first one (`agent_started_at` still
  null) it writes zero counters, an empty `models` and `cost = 0`; writing the zeros with the
  start means a null `cost` can only mean a model with no price. In a later session it keeps
  the totals the earlier ones wrote. Every time it writes `billing`, keeps the first
  `agent_started_at` and clears `usage_final_at`, so a session that dies before its final write
  leaves the run not final. `usage_updated_at` is left as it is: this session has saved nothing yet.
- `recordUsage` writes the running totals while the agent works.
- `recordFinalUsage` writes the closing totals and sets `usage_final_at`.

Both usage writes set the totals to absolute values and never add to them, so a write that is
retried cannot count a call twice. The pipeline adds the session's usage to what the earlier
sessions summed to before it offers a write. It keeps one save in flight and collapses the offers
made meanwhile into the newest (`usage-saver.ts`), so totals reach the row in order.

### The three states

The API reports each run's usage with a `state`, derived from stored facts, never stored.
`usageStateOf` in `entities/model-usage.ts` decides. A run with `usage_incomplete` set is `at_least`
whatever else is true; the table covers the rest:

| `usage_final_at` | `unknown_calls` | Run status | State      | Meaning                                                    |
| ---------------- | --------------- | ---------- | ---------- | ---------------------------------------------------------- |
| null             | any             | `running`  | `live`     | The agent is working; the totals are a snapshot.           |
| null             | any             | any other  | `at_least` | No final write: the worker died or lost its lease mid-run. |
| set              | 0               | any        | `exact`    | Every call was counted.                                    |
| set              | above 0         | any        | `at_least` | At least one call went upstream and could not be read.     |

`at_least` is a lower bound: the real spend is the number shown or more. A null cost is a separate
fact, not a state: it reads "cost unknown" next to whichever state applies.

A ticket's total sums its runs in one statement (`sumUsageByTicketIds` in
`repositories/run-usage-repository.ts`: a single `GROUP BY ticket_id`, whatever the number of
tickets). It counts only runs whose `agent_started_at` and `billing` are set. The total is
`atLeast` when any run is, `live` when any run is, and its cost is null when any run's
cost is null, because a sum with a hole in it is not a lower bound. The SQL repeats `usageStateOf`
(`AT_LEAST_SQL`, `LIVE_SQL`); a test holds the two together.

## Budgets on repos and runs

A repo has a monthly budget and a run a spending cap, and each agent session reserves part of both
before it starts ([Limits and budgets](architecture.md#limits-and-budgets)). The money is
`decimal(12,6)`, the precision of `runs.cost`. Every amount is a bare number, so each row also
holds the `currency` it is in; the money columns carry no unit in their names.

**The repo's counters are the enforced figure, not a sum over `runs`.** `budget_spent` and
`budget_reserved` change in the same statement that decides a reservation: one `UPDATE` that
holds the repo row's lock, so two workers cannot both see $1 left and both take it. A budget is
never checked against `runs.cost`, which can be a lower bound or null, and a run's cap is
checked against `runs.budget_charged`. Summing `budget_charged` over a repo's runs does not
have to match the counters, by design: the counters hold the current month only and reset at the
first reserve of the next; and a settle that finds the month changed charges the run and not the
repo. Do not repair one from the other.

| Column                  | Table   | Why it exists                                                                                                                                                                                                                       |
| ----------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run_cap`               | `repos` | The cap each of the repo's runs is held to. Null means `DEFAULT_RUN_CAP` ($2), so a default that changes reaches every repo that never set one. The API takes $0.25 to $100, in whole cents.                                        |
| `monthly_budget`        | `repos` | The month's budget. Null means `DEFAULT_MONTHLY_BUDGET` ($25). The API takes $0.01 to $1000, in whole cents. No repo is unlimited.                                                                                                  |
| `budget_month`          | `repos` | The UTC month, `YYYY-MM`, that the two counters below belong to. Null until the first reservation.                                                                                                                                  |
| `budget_spent`          | `repos` | `NOT NULL`, default 0. The charges settled this month.                                                                                                                                                                              |
| `budget_reserved`       | `repos` | `NOT NULL`, default 0. The reservations open this month. A reserve may take only what the budget has left after spent and reserved.                                                                                                 |
| `run_cap`               | `runs`  | The cap the run is held to, written once at its first reservation (`COALESCE(run_cap, ?)`), so changing the repo's cap mid-run cannot make the allowance, the stop message and the card disagree. Null until it reserves.           |
| `currency`              | `repos` | `char(3) NOT NULL`, default `USD`. The currency of the cap, the budget and both counters. A new run copies it when its cap is stamped.                                                                                              |
| `currency`              | `runs`  | `char(3) NOT NULL`, default `USD`. The currency of the cap, the charges and `cost`, written with the cap and, like it, only once (`CASE WHEN run_cap IS NULL …`), so a repo changing currency mid-run cannot re-denominate the run. |
| `budget_charged`        | `runs`  | `NOT NULL`, default 0. The sum of the run's settled charges; the run cap is enforced against it.                                                                                                                                    |
| `budget_reserved`       | `runs`  | The session's open reservation. Null means none is open.                                                                                                                                                                            |
| `budget_reserved_month` | `runs`  | The month that reservation came out of, so its settle goes back to the same month's counters, and to nothing if the month has rolled over.                                                                                          |
| `budget_limited_by`     | `runs`  | `run_cap` or `repo_budget`: which limit sized the open reservation, so a stop names the right one.                                                                                                                                  |

**Currency is stored once per row, not per column.** One `currency` covers every amount on its
row, so a row cannot hold a cap in one currency and a charge in another. `reserveSession` asserts
that the run, its repo and the price table agree (`assertSameCurrency`) and throws if not: that is
a broken invariant, not a budget stop. A ticket whose runs disagree has no summed cost
(`cost` null, `costUnknown`), since adding amounts of different currencies gives no figure worth
showing. The budgets migration also renames `runs.cost_usd`, added by the run-usage migration, to
`cost`, so rolling back the usage migration alone while budgets is applied fails; undo
budgets first.

The month is `char(7)`, not a `date`: `pg` turns a date into a JS `Date` in local time, and the
month is only ever compared. The reserve statement takes it from the database's clock
(`to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM')`). A counter whose `budget_month` is not
the current month reads as 0 (`repoBudgetView`, for the board); nothing writes it until the next
reserve of that repo, which resets both counters in the same statement.

The writes:

- `reserveBudget` (`repo-budget-repository.ts`) is one statement: lock the repo row, size the
  reservation (the share, cut to the month's remainder, truncated to 6 decimals), refuse it under
  $0.25, and set the counters, resetting them first when the month changed. No row back means the
  repo has no room.
- `snapshotRunCap` and `recordReservation` are fenced like every run write, through `updateOwned`.
  `recordCharge` is fenced the same way and also requires an open reservation
  (`budget_reserved IS NOT NULL`), so a second settle of one reservation matches nothing. It
  adds to `budget_charged` in SQL and clears the three reservation columns together.
- `releaseBudget` adds the charge to `budget_spent` and takes the reservation off
  `budget_reserved` (never below 0), `WHERE id = ? AND budget_month = ?`.
- `chargeExpiredReservation` is the one budget write that is not fenced on the worker. The lease
  sweep calls it for a run whose worker is gone, matching `status = 'running'` and an open
  reservation (`budget_reserved IS NOT NULL`). Matching only while a reservation is open keeps a
  settle that raced it from being charged twice.

A reserve and a settle each run in one transaction that locks the run row, then the repo row. The
transaction is what keeps a run's open reservation and its repo's `budget_reserved` in step.

## Trace id on runs

`runs.trace_id` names the one trace that a run's claims, sessions, model calls and checks are
exported into (see [Tracing](architecture.md#tracing)). The headless worker offers a fresh id with
every claim, and the claim statement keeps the one the run already has:
`trace_id = COALESCE(trace_id, ?)` in `CLAIM_NEXT_QUEUED_SQL`. It is written in the same statement
that sets `status = 'running'` and `worker_id`, so a traced claim never returns a run without its id.

- **Why `COALESCE`.** A requeued run (the sweep requeues one whose worker died or lost its lease) is
  claimed again, possibly by another worker. Keeping the first id puts every claim of the run in one
  trace, as sibling claim spans, instead of one trace per claim that nobody could stitch together.
  It is written by the claim, not later, so a worker that dies straight after claiming still leaves
  an id the next claim joins. "Try again" makes a new run, which gets its own trace.
- **Why nullable.** A claim made with tracing off offers `null`, and `COALESCE(trace_id, NULL)`
  neither sets nor erases anything. So the column is null for simulated and `/factory` runs, for
  runs claimed before the migration and for runs of a worker with no Langfuse keys. The API builds
  the dashboard's "Open trace" link only from a non-null id, so none of them shows a dead link. A
  run first claimed untraced and later claimed by a traced worker gets its id at that later claim.
- **Why a `CHECK`.** An OpenTelemetry trace id is 32 lowercase hex digits. A value of any other
  shape would build a link that opens nothing, and the check makes a bug there fail at the claim,
  where it is seen.

The id never changes after the first traced claim, and no fenced write touches it: the claim is its
only writer.

## Telegram tables

The [Telegram bot](architecture.md#telegram) keeps three small tables. None of them is read by the
API or the dashboard; the bot process is their only user. Its token and the owner's Telegram id are
configuration and are never stored.

| Table              | What it holds                                                                                                                           |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `telegram_updates` | The `update_id` of every update the bot accepted from the owner, and when. It is the dedupe.                                            |
| `telegram_drafts`  | One row per issue the owner is writing: repo, title, body, status, the issue number once it exists and when Start build was pressed.    |
| `telegram_state`   | One row. `selected_repo_id` is the repo `/repo` chose. `notified_event_id` is the id of the last event the bot has finished telling of. |

**Updates.** Telegram's `update_id` is the identity, so it is the primary key, and
`telegram-update-repository.createOne` is `INSERT ... ON CONFLICT DO NOTHING RETURNING`: a row back
means this caller handled it first. The row is written before the update is handled, so a crash
loses an update instead of handling it twice. Only updates from the owner's private chat reach the
table; everything else is ignored without a write.

**Drafts.** A draft is `pending` until the owner presses Create issue. Every move is one
conditional statement, `updateOneStatus`:
`UPDATE ... WHERE id = ? AND status = <from> RETURNING *`.

| Move                     | When                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------- |
| `pending` to `creating`  | Create issue was pressed: the claim. A second press gets no row and does nothing.  |
| `creating` to `pending`  | GitHub refused the write (a 4xx): nothing was created, so the owner may try again. |
| `creating` to `created`  | GitHub answered with the issue; `issue_number` is written in the same statement.   |
| `pending` to `cancelled` | Cancel was pressed.                                                                |

A write whose outcome is unknown (a timeout, a 5xx, a dropped connection) leaves the draft in
`creating` on purpose. The issue may exist, and a second Create issue could open a duplicate, so
the bot tells the owner to check GitHub and never retries by itself. `build_started_at` follows the
same rule: `updateOneBuildStarted` sets it only on a `created` draft that has none and clears it
only on one that has it, so one press adds the label; a refusal clears the mark and an unknown
outcome keeps it.

**State.** `telegram-state-repository.updateOne` is an upsert on `id = 1` that writes only the
fields the patch carries, so choosing a repo never touches the cursor and moving the cursor never
touches the choice. `findOne` reads a missing row as two nulls rather than failing, and the
cursor's meaning depends on telling the nulls apart:

- `notified_event_id` null: the bot has never started. The first start reads
  `event-repository.findLatestId`, stores it (or `0` when no event exists) and notifies nothing, so
  history is never replayed.
- `notified_event_id = 0`: the bot started and found no event. Every later event is new.
- Otherwise the id of the last event the bot attempted to tell of. It is written after each event's
  send attempt, so a send that fails is not retried and a restart replays nothing: at most once. A 429
  and a send that got no answer are the exceptions: the batch stops and the cursor stays (the second
  only until the event is ten minutes old), because the message was refused or never left.

`notified_event_id` is `int8`, so it comes back as a string and the repository converts it with
`Number()`, as it does `max(id)` in `findLatestId`.

**Retention.** The bot deletes `telegram_updates` rows by `received_at` and `telegram_drafts` rows
by `created_at` once they are seven days old, whatever the draft's status, and does so every hour
(`deleteManyOlderThan`). `telegram_state` is never pruned. An update older than that is no longer
redelivered by Telegram, so the dedupe row has done its work.

**Reading the event log.** The notification loop reads the same `events` table the timeline writes,
through two more repository functions: `findManyAfterId` (events with `id` above the cursor, of the
notified types, in id order, at most 50, and only those older than ten seconds by
`clock_timestamp()`) and `findLatestId`. The settle window exists because `events.id` is assigned
at insert but a row becomes visible at commit, so a transaction that inserted id 5 and is still
open can be overtaken by one that committed id 6; reading id 6 first and moving the cursor past 5
would lose it. Waiting ten seconds before an event counts keeps the cursor behind any such
transaction.

The integration tests empty every table between tests, which removes the seeded `telegram_state`
row. That is why `findOne` reads a missing row as two nulls and `updateOne` is an upsert: a missing
row is "nothing stored", never a failure.

## Append-only events

`event-repository.ts` exposes `createOne`, `findMany`, `findLatestByTicketIds`, `findManyAfterId`
and `findLatestId`: no update, no delete. The timeline is the audit trail; correcting it means appending an event. Write events
through `timeline-manager.recordEvent`, which also bumps the ticket.

### What each run came to

Nothing extra is stored for this: a failure is always one of the fixed texts in
`entities/run-failures.ts`, so the timeline can be grouped by it. When a pull request closes, its
event's payload also says whether the factory pushed the last commit (`headPushedByFactory`). It
compares the last commit only, so one a person made before a later factory round is missed. Events
from before AF-28 don't have it.

```sql
WITH last_session AS (
  SELECT DISTINCT ON (run_id) run_id, message
  FROM events
  WHERE type = 'agent_session_ended'
  ORDER BY run_id, id DESC
)
SELECT p.name AS repo, t.issue_number AS issue, r.id AS run, r.status,
  CASE WHEN r.status = 'failed' THEN f.message END AS failure,
  CASE WHEN f.message LIKE 'Gave up after%' THEN s.message END AS last_session,
  r.sessions_started AS sessions, round(r.cost, 2) AS cost,
  r.review_id IS NOT NULL AS review_round,
  m.payload->>'headPushedByFactory' AS merged_as_pushed
FROM runs r
JOIN tickets t ON t.id = r.ticket_id
JOIN repos p ON p.id = t.repo_id
LEFT JOIN events f ON f.run_id = r.id AND f.type = 'run_finished'
LEFT JOIN last_session s ON s.run_id = r.id
LEFT JOIN events m ON m.run_id = r.id AND m.type = 'pull_request_merged'
WHERE r.agent = 'claude-headless'
ORDER BY r.id;
```

A pull request was accepted unaided when `merged_as_pushed` is true and no run of its ticket is a
`review_round`.

## `int8` comes back as a string

`pg` returns `bigint` (`events.id`, `repos.github_id`, `repos.installation_id`, the five token
columns on `runs`, `telegram_updates.update_id` and `telegram_state.notified_event_id`), `numeric`
(`runs.cost`, and the budget columns: `run_cap`, `monthly_budget`, `budget_spent` and
`budget_reserved` on `repos`, `run_cap`, `budget_charged` and `budget_reserved` on `runs`),
`count()`, `sum()` and `max()` of a `bigint` as strings. Convert with `Number()` in the
repository's `reverseTransform` and in test helpers; `run-row.ts` does it for the usage and budget
columns of a run, `repo-row.ts` for a repo's, and `sumUsageByTicketIds` does it for the sums. The
`char(7)` months are plain strings and need no conversion.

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
  (`review` back to `in_progress`, `disconnected` to `connected`) and deletes the events of the
  three `pull_request_*` types the old check lacks, or the narrower check would fail. Every
  integration suite starts by rolling back, so this runs often. The two newest migrations (repair
  loop event types, merge conflicts) do not delete: their `down` refuses while events of their
  types exist.
- After pulling a branch with a new migration, run `pnpm db:migrate` against the dev database. A
  worker on the old schema fails at its first claim: the claim writes `claim_count` and
  `sessions_started`, which it does not have.
- The dev database is `agent_factory`; `docker/postgres/01-create-test-database.sql` creates
  `agent_factory_test` on first boot of the volume. Connection strings come from `DATABASE_URL`
  (default `postgres://agent_factory:agent_factory@127.0.0.1:5432/agent_factory`).
- If the volume already existed before the init script, create the test database by hand or run
  `docker compose down -v` (this deletes the dev data).
