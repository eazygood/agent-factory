# Agent Factory

Turns issues from connected GitHub repositories into tested, reviewed pull requests. A dashboard
shows which agent owns each ticket, what it is doing, and when it needs your input.

Milestone 1 is the local workflow: intake, a queue, a **simulated** worker and the dashboard.
GitHub intake is in: a signed webhook turns a `factory` label into a queued ticket. With
`AGENT=claude-headless` a worker takes that ticket, runs Claude Code in a Docker container (its
model calls go through the worker's own proxy, which holds the key and meters usage), runs the
repo's checks there, pushes a branch and opens a pull request; closing the PR moves the ticket to
Done or Failed. Closing a failed ticket's GitHub issue moves it to Closed, off the board. A failed check or a failed agent session starts another agent session, up to 3 per
run across claims. An issue keeps one branch and one pull request, and "Try again" on the dashboard
queues a failed ticket onto them. Submitting a review with "Request changes" on that pull request
sends the ticket back to the agent, which builds on the pull request's current code and also reads the
issue's comments. A headless worker also checks the open pull request of each
ticket in Review, and the dashboard badges one that conflicts with the default branch. `POST /api/tickets/:ticketId/resolve-conflicts` (no button yet) has the agent merge the default
branch into that pull request, resolve the conflicts and push one merge commit. Each agent
session reserves its share of the run's cap (default $2) and the repo's monthly budget (default $25)
before it starts, and the proxy refuses its calls once that allowance is spent; the dashboard shows
both. The other real agent is a Claude Code session driven by the
`/factory` skill in `skills/factory`. Everything the simulated agent does is labelled SIMULATED.
With the opt-in `tracing` compose profile and the `LANGFUSE_*` variables, a headless worker exports one
trace per run to a local Langfuse (ids, numbers and fixed labels only, never a prompt, a response or
the issue's text), and the dashboard links to it.
An optional Telegram bot (`pnpm telegram`, one allowed user) drafts a ticket's GitHub issue from a chat
message and creates it through the GitHub App; **Start build** is a separate button that adds the
`factory` label. It sends pull request and failure notifications, with a Try again button on a failure, and asks
Allow or Deny when a run was refused a host.

Read [`docs/agent_docs/architecture.md`](docs/agent_docs/architecture.md) before changing code.

The files listed in `.github/factory-protected-paths` (migrations, isolation, budgets, lint, test and
package config) are written by a human: a factory run that changes one fails, so do not edit them there.

## Commands

```bash
docker compose up -d --wait postgres   # Postgres on 127.0.0.1 (dev and test databases)
pnpm db:migrate                        # apps/api/src/migrate.ts: knex latest
pnpm dev                               # api on :3000 + web on :5173 (Vite proxies /api)
pnpm worker                            # one worker; run it in a second terminal for two
pnpm agent:image                       # build the headless agent's Docker image (agent-factory-agent:3)
AGENT=claude-headless pnpm worker      # the headless worker; needs the variables in .env.example
pnpm telegram                          # the Telegram bot; run one; needs the variables in .env.example
pnpm tracing:up                        # opt-in: Langfuse on 127.0.0.1:3100 (needs ~4 GB in Colima; README, Tracing)
pnpm tracing:down                      # stop it, keep its data; never `docker compose --profile tracing down`
pnpm intake:sample                     # submit a sample issue; repeat it to see the dedupe
pnpm intake:sample --issue 2 --fail    # issue #2, its simulated check fails
pnpm intake:sample --repo owner/name   # a ticket in another repo
pnpm repo:configure --repo owner/name  # a repo's senders, checks and limits (--allow, --allow-host, --checks-file, --run-cap, --monthly-budget)
pnpm smee                              # forward GitHub webhooks from SMEE_URL to the API
pnpm lint                              # eslint, zero warnings tolerated
pnpm format                            # prettier (format:check is read-only)
pnpm typecheck                         # tsc --noEmit, all workspaces
pnpm test                              # contracts, api unit, web component
pnpm test:integration                  # needs Postgres running
pnpm test:docker                       # isolation and limits on real Docker; skips without it
pnpm build                             # the web bundle
pnpm db:make <name>                    # new migration in apps/api/migrations
```

Docker runtime is Colima. If containers fail, check `colima status`.

## Architecture

**Data flow:** Routes → Mediators → Managers → Repositories → Adapters. Dependencies move
downward only. Never skip a layer, never call upward. Entry points are `routes/` (HTTP), `cli/`
(`intake:sample`), `worker/` (`pnpm worker`) and `telegram-bot/` (`pnpm telegram`). `cli/` posts to the API
over HTTP; `worker/` and `telegram-bot/` call managers only. `app.ts`, `worker/worker-runtime.ts` and
`telegram-bot/telegram-runtime.ts` are the composition roots. `eslint.boundaries.mjs` enforces the
boundaries.

**The server and the worker are separate processes.** They share Postgres, and the workspaces
directory the API reads run logs from. Intake writes a queued run; a worker claims it. Any number
of workers can run at once.

**The agent is injected.** The worker gets a `CodingAgent` (`entities/coding-agent.ts`) from its
runtime: the simulated agent, or with `AGENT=claude-headless` the headless one plus the ports it
works through (`entities/run-ports.ts`). Either replaces the other without touching a manager.

**Entity managers own one table; orchestrating managers own none.** `repo-`, `ticket-`, `run-`,
`event-`, `delivery-`, `telegram-update-`, `telegram-draft-`, `telegram-state-` and `network-request-manager` each call only
their own repository. `intake-`, `worker-`, `external-run-`, `board-`, `ticket-retry-`, `budget-`, `conflict-run-` and
`run-lease-manager` compose them, and so do the eight in `managers/github/`: `webhook-`, `installation-`, `trigger-`, `trigger-queue-`, `review-trigger-`, `outcome-`,
`merge-conflict-manager` and `run-pipeline/pipeline-manager`, and the seven in `managers/telegram/`
(`telegramManager`). `timeline-manager` is the only way to write an event: it also bumps the ticket.

**Managers are imported through `managers/index.ts`** by mediators and workers
(`import { githubManager } from '../managers/index.ts'`, then `githubManager.webhookManager.…`).
A manager imports its siblings by path, never the barrel; lint enforces it.

Full detail, with the intake / claim / run sequence, in
[`architecture.md`](docs/agent_docs/architecture.md).

## Critical rules

- **The unique constraint and `SKIP LOCKED` decide.** Never read-then-write to dedupe a ticket or
  claim a run.
- **Events are append-only.** The event repository exposes no update or delete.
- **SIMULATED comes from stored facts.** On a card, from the current run's `agent`; on an event,
  from `events.simulated`. Intake events and `run_claimed` are never simulated.
- **Never store agent error text on the timeline.** It may carry secrets; it goes to the log only.
  The same goes for anything an issue, the agent, git or GitHub can influence: output, errors,
  patch paths. The timeline gets fixed messages; the redacted run log gets the rest.
- **After a claim, only the owner writes the run.** Every write is fenced on
  `status = 'running' AND worker_id = ?`; null back means the lease is lost, so stop.
- **`pg` returns `int8` and `count()` as strings.** Convert with `Number()` in
  `reverseTransform`.
- **Every time column is `timestamptz`.**
- **Migrations use literals, not imported constants.** A migration is a frozen record.
- **Object destructuring** for all function arguments: `{ db, ticketId }`.
- **CRUD naming:** `createOne`, `findOne`, `findMany`, `updateOne`.
- **Guard clauses** over `else if`; return early.
- **Let errors bubble** to the registered Fastify handler; routes never catch.
- **No magic numbers**; use named constants.
- Files ≤ 200 lines (enforced by lint). Functions well under 150.
- Run `pnpm lint && pnpm format && pnpm typecheck && pnpm test` before asking for approval to
  commit, and `pnpm test:integration` when you touch the API.

## Validation — three boundaries

1. **User input → client** — UX only (feedback, disabled controls).
2. **Client → API** — a zod schema on every route that takes input (`routes/schemas/`). **The
   server never trusts the client.**
3. **API → client** — **parse every response with its contract schema** in the query function,
   before it reaches a component.

Use the same zod schemas from `packages/contracts` on both sides. `contracts` holds only what the
API and the web exchange; a schema only the API uses lives beside its layer.

## Frontend rules

- Components ≤ 150–200 lines; split into children beyond that.
- JSX ≤ 50 lines per component.
- **Maximum 3 props per component**; group related values into one typed object.
- No unused props. No hardcoded values; use constants.
- Server state belongs to TanStack Query. There is no client store.
- `useEffect` only where genuinely unavoidable.
- Styles are CSS modules, colocated with the component.
- Every screen has empty, loading and error states.
- Comments explain _why_, never _what_, maximum 3 lines.

## Delivery

- All work happens in `.worktrees/` (gitignored).
- Branch: `AF-<n>_<short_text>`, 5 words or fewer.
- Commit subject: `AF-<n>: <summary>`, ending with the trailer
  `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- PR title: `AF-<n>: <summary>`.
- **A complex change gets a diagram in its PR body.** That means a change that adds a process or
  entry point, crosses two or more layers or processes, or talks to a new external system. Put it
  under `## How it works`, right after "What and why": a Mermaid `flowchart LR` with each process
  as a `subgraph`, external systems outside them and every arrow labelled with what moves, then a
  `sequenceDiagram` of the happy path with its failure branch when the order matters. Draw what
  the change adds or alters, not the whole system. No secrets, ids or issue text in labels. A
  small fix gets none.
- Default branch is `master`, not `main`.
- **Never run `git add`, `git commit` or `git push` without an explicit request.**
- Use the `gh` CLI for all GitHub operations.

## Agent docs

| Document                                             | Content                                                                                                                 |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [`architecture.md`](docs/agent_docs/architecture.md) | Layers and lint rules, intake / claim / run sequence, headless run and lease, limits and budgets, agent seam, SIMULATED |
| [`database.md`](docs/agent_docs/database.md)         | Nine tables, constraints and why, append-only events, migrations                                                        |
| [`testing.md`](docs/agent_docs/testing.md)           | Test levels, the test database, the two-process worker test, manual acceptance, the skill walkthrough                   |

Local design notes in `docs/superpowers/` are gitignored and not part of the repo.
