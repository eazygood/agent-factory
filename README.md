# Agent Factory

Agent Factory turns issues from connected GitHub repositories into tested, reviewed pull requests. A dashboard shows which agent owns each ticket, what it is doing, and when it needs your input.

Milestone 1 is the local workflow: issue intake, a queue, a **simulated** worker and the dashboard. There is no GitHub integration, and everything the worker does is labelled SIMULATED. The only real agent is a Claude Code session driven by the `/factory` skill (see [Run an issue with Claude Code](#run-an-issue-with-claude-code)).

Before changing code, read [`CLAUDE.md`](CLAUDE.md) and [`docs/agent_docs/architecture.md`](docs/agent_docs/architecture.md).

## Prerequisites

- Node 26 (`.nvmrc`)
- pnpm 12.4.2: `npm install --global pnpm@12.4.2` (Node 26 no longer ships corepack)
- Docker for Postgres. On macOS, Colima: `colima start`

```bash
pnpm install
```

## Local commands

In order:

```bash
docker compose up -d --wait postgres   # Postgres on 127.0.0.1:5432
pnpm db:migrate                        # create the tables
pnpm dev                               # API on :3000 and the dashboard on :5173
pnpm worker                            # a worker; run it in a second terminal for two
pnpm intake:sample                     # submit a sample issue; run it twice to see the dedupe
pnpm intake:sample --issue 2 --fail    # issue #2, whose simulated check fails
pnpm intake:sample --repo owner/name   # a ticket in another repo
```

Checks and tests:

```bash
pnpm lint && pnpm format && pnpm typecheck && pnpm test
pnpm test:integration                  # needs Postgres running
pnpm build
pnpm db:make <name>                    # new migration
```

`POSTGRES_PORT` changes the host port Postgres listens on (change `DATABASE_URL` to match). `DATABASE_URL`, `API_PORT`, `WORKER_ID`, `WORKER_POLL_INTERVAL_MS` and `SIMULATED_STEP_DELAY_MS` override the defaults; see `apps/api/src/config/index.ts`. Give each worker its own `WORKER_ID` if you want readable ids.

## Walkthrough

With Postgres up, migrated, `pnpm dev` running, and two terminals each running `pnpm worker`, open http://localhost:5173.

1. Run `pnpm intake:sample`. It prints `Created ticket 1 for demo/async-utils#12`. A card appears in Queued, then moves to In progress, then Done. Once claimed, it carries the SIMULATED badge and exactly one worker id (the two workers never both take it).
2. Run `pnpm intake:sample` again. It prints `Duplicate ignored: demo/async-utils#12 is ticket 1`. No second card appears.
3. Click the card. The timeline lists every event, including the duplicate line. Refresh the page: the events are identical.
4. Run `pnpm intake:sample --issue 2 --fail`. The new card lands in Failed.
5. Run `pnpm intake:sample --repo demo/billing-api`. A second repo chip appears. Filtering by it shows one card.
6. Stop each worker with Ctrl-C or `kill -TERM <pid>`. It prints `stopped`, and a run in flight finishes first.

To repeat the walkthrough from a fresh database (this deletes all dev data and restarts ids):

```bash
docker compose down -v && docker compose up -d --wait postgres && pnpm db:migrate
```

## Run an issue with Claude Code

The `/factory` skill solves a GitHub issue in your terminal while the dashboard follows live. Claude Code does the work in a clone of the issue's repo; the skill registers the ticket, claims it and reports each step to the API, so the card moves and the timeline fills as the session goes.

Install it once, from this checkout:

```bash
ln -s "$(pwd)/skills/factory" ~/.claude/skills/factory
```

Then, with `pnpm dev` running, open Claude Code in a clone of the issue's repo:

```text
/factory https://github.com/owner/name/issues/12
```

`owner/name#12` works too. The skill talks to `http://localhost:3000`; set `FACTORY_URL` in your shell, or tell it another URL, if the API runs elsewhere. It needs `gh`, `curl`, `jq` and `openssl` on your PATH.

On the dashboard (http://localhost:5173) the card carries a `claude-code` chip with the session id, never SIMULATED, and the simulated worker leaves it alone. Each file read, edit and check the session reports appears on the timeline marked "reported by agent". The run lands in Done when at least one check ran and all exited 0, and in Failed otherwise. After a successful run the skill asks before it commits, pushes the branch and opens a draft PR that says `Closes #<n>`. Without your yes it runs no git write command, and it never merges or closes the issue itself.

Known limits:

- A session that dies leaves its run `running`; nothing times it out.
- A failed run cannot be retried, and running `/factory` on the same issue again is refused with the stage and holder.
- The PR's check results are what the agent reported, not CI, and the factory does not record the PR URL.
- The API has no authentication. Run it only on localhost.
- Resetting the dev database (above) clears these tickets too.
