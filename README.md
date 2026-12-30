# Agent Factory

Agent Factory turns issues from connected GitHub repositories into tested, reviewed pull requests. A dashboard shows which agent owns each ticket, what it is doing, and when it needs your input.

Milestone 1 is the local workflow: issue intake, a queue, a **simulated** worker and the dashboard. Everything the simulated worker does is labelled SIMULATED. GitHub intake is in as well (see [GitHub intake](#github-intake)): a `factory` label on an issue queues a ticket. The headless worker (see [The headless agent](#the-headless-agent)) takes it, runs Claude Code in a Docker container, runs the repo's checks, pushes a branch and opens a pull request; merging or closing that pull request moves the ticket to Done or Failed. The other real agent is a Claude Code session driven by the `/factory` skill (see [Run an issue with Claude Code](#run-an-issue-with-claude-code)). A headless worker can also export one trace per run to a local Langfuse, linked from the ticket page (see [Tracing with Langfuse](#tracing-with-langfuse)). An optional Telegram bot lets you draft and create an issue from your phone, start its build as a separate press and hear when a pull request is ready or a run failed (see [Telegram bot](#telegram-bot)).

Before changing code, read [`CLAUDE.md`](CLAUDE.md) and [`docs/agent_docs/architecture.md`](docs/agent_docs/architecture.md).

## Prerequisites

- Node 26 (`.nvmrc`)
- pnpm 12.4.2: `npm install --global pnpm@12.4.2` (Node 26 no longer ships corepack)
- Docker for Postgres. On macOS, Colima: `colima start`. The headless worker needs Docker Engine 28
  or later: older ones leave the host reachable from a run's internal network
- git 2.38 or later for the headless worker: it merges with `git merge-tree --write-tree`, and hands
  git the GitHub token through the environment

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
pnpm tracing:up                        # optional: Langfuse on 127.0.0.1:3100, see "Tracing with Langfuse"
pnpm telegram                          # optional: the Telegram bot, see "Telegram bot"
```

Checks and tests:

```bash
pnpm lint && pnpm format && pnpm typecheck && pnpm test
pnpm test:integration                  # needs Postgres running
pnpm build
pnpm db:make <name>                    # new migration
```

`POSTGRES_PORT` changes the host port Postgres listens on (change `DATABASE_URL` to match). `DATABASE_URL`, `API_PORT`, `WORKER_ID`, `WORKER_POLL_INTERVAL_MS` and `SIMULATED_STEP_DELAY_MS` override the defaults; see `apps/api/src/config/index.ts`. `WORKER_ID` is a readable prefix: every worker process adds a random suffix (`headless-a` becomes `headless-a-<hex>`), so two workers never share an id. At most 55 characters. `AGENT=claude-headless` makes a worker the headless one (see [The headless agent](#the-headless-agent)); the default is `simulated`.

The API only answers requests whose `Host` is `localhost`, `127.0.0.1` or `[::1]`, so a web page cannot reach it through DNS rebinding. Other names get a 403, even when `API_HOST` binds another interface.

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
- The API has no login: the loopback `Host` check is its only guard, plus a token on the one route that edits a repo's configuration. Run it only on localhost.
- Resetting the dev database (above) clears these tickets too.

## GitHub intake

A GitHub App watches a repo. When its owner labels an issue `factory`, a signed webhook queues a ticket on the dashboard. GitHub cannot reach `localhost`, so the webhook goes through a [smee.io](https://smee.io) channel and `pnpm smee` forwards it to the API. Use a private test repo while you try this out.

### 1. Create the GitHub App

On the account that will own the factory: Settings, Developer settings, GitHub Apps, New GitHub App.

- **Name and homepage:** anything. The homepage is required but unused.
- **Webhook:** active. The webhook URL is your smee channel, not this machine. Open https://smee.io/new and paste the channel URL it gives you (`https://smee.io/<id>`). Anyone who has the URL can read what passes through the channel, so keep it out of the repo.
- **Webhook secret:** a random string of at least 16 characters, for example `openssl rand -hex 32`. Keep a copy: it goes into `.env` below, and the factory never prints or logs it.
- **Content type:** `application/json`. GitHub Apps send JSON; if your form offers a choice, pick it. The forwarder re-serialises the body as JSON, so no other type survives it.
- **Repository permissions:** Contents: Read and write. Pull requests: Read and write. Issues: Read-only (Read and write if you will use the [Telegram bot](#telegram-bot)). Checks: Read-only. Actions: Read-only. Metadata: Read-only. Grant nothing else; in particular no Workflows.
- **Subscribe to events:** `issues`, `pull_request`, `pull_request_review` (shown as **Pull request review**), `installation` and `installation_repositories`, as far as the form lists them. `pull_request` is how the factory learns that a pull request it opened was merged or closed; any other `pull_request` action is ignored. `pull_request_review` is how [Request changes](#request-changes) reaches it; without it a review does nothing. An App that already exists needs the event added in its settings.
- **Where can this App be installed:** only on this account.
- **Private key and App id:** only the headless worker needs them (see [The headless agent](#the-headless-agent)). The App id is on the App's page, and Generate a private key downloads a `.pem`.

The headless worker uses these permissions to read the issue as it is when a run starts, clone the repo, push a branch, open, update or reopen the pull request and request a review, and read the check runs of a pull request (Checks and Actions; Actions is for reading job logs). The webhook intake itself never calls GitHub. Issues write is used by the Telegram bot only, to create an issue and add the `factory` label; the worker asks GitHub for read access to issues.

### 2. Install it on a test repo

On the App's page, Install App, choose your account and Only select repositories, then the test repo. The factory only hears about the install while the API and `pnpm smee` are running (steps 4 and 5). If they were not, redeliver the `installation` delivery from the App's Advanced tab once they are. Redelivery only helps when the API never received the first delivery: a delivery it answered, even as ignored (for example because `FACTORY_GITHUB_OWNER` was wrong), is stored, and replaying it does nothing. After fixing the owner, reinstall the App on the repo to send a new one. The repo then appears as `connected` (`curl -s localhost:3000/api/repos`).

### 3. Protect the default branch

The App can write to the repo, so require a review before anything lands: on the test repo, Settings, Branches (or Rules), add a rule for the default branch with Require a pull request before merging and 1 required approval.

### 4. Configure `.env`

```bash
cp .env.example .env     # gitignored; every API script loads it, and a variable already set in the shell wins
```

| Variable                | Value                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------- |
| `GITHUB_WEBHOOK_SECRET` | The webhook secret from step 1                                                         |
| `FACTORY_GITHUB_OWNER`  | The login of the account that owns the App and the installation (case-insensitive)     |
| `FACTORY_API_TOKEN`     | A token of at least 32 characters, for example `openssl rand -hex 32`; step 6 sends it |
| `SMEE_URL`              | The smee channel URL from step 1                                                       |

Set the secret, the owner and the token together: with only one of the first two the API refuses to start, with both but no token it refuses too, and with neither GitHub intake is off and the webhook route does not exist. `.env.example` also lists `AGENT`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_PATH`, a model key (`FACTORY_ANTHROPIC_API_KEY` or `FACTORY_OPENROUTER_API_KEY`), `FACTORY_AGENT_MODEL`, `FACTORY_MODEL_PROXY_BIND_HOST`, `FACTORY_MODEL_PROXY_CONNECT_HOST` and `FACTORY_WORKSPACES_DIR`; they only matter for the headless worker (see [The headless agent](#the-headless-agent)), so leave them commented out until then. Restart `pnpm dev` after changing `.env`.

### 5. Forward the webhooks

With `pnpm dev` running, in another terminal:

```bash
pnpm smee    # forwards SMEE_URL to http://127.0.0.1:3000/api/github/webhooks; Ctrl-C stops it
```

It prints each forwarded delivery and the status the API answered. Without `SMEE_URL` it exits 1 with `Set SMEE_URL in .env to your smee.io channel`. It forwards to the API's `API_HOST` and `API_PORT` and to nothing else.

### 6. Choose who can trigger a run

A label counts only when the person who added it is on the repo's allowlist. Installing the App puts the owner on it. A refused label (sender not on the list, repo not connected, daily cap reached) is stored and is not retried by GitHub's Redeliver, which answers 200 as a duplicate and creates nothing: after fixing the cause, remove the `factory` label and add it again. To add or remove people, to store the check commands the worker will run, or to set a repo's spending limits (this sends `FACTORY_API_TOKEN`, so it needs `.env` or the variable in your shell):

```bash
pnpm repo:configure --repo owner/name --allow octocat --allow hubot-fan
pnpm repo:configure --repo owner/name --disallow octocat
pnpm repo:configure --repo owner/name --checks-file ./checks.json
pnpm repo:configure --repo owner/name --run-cap 5 --monthly-budget 50
pnpm repo:configure --repo owner/name --run-cap default
pnpm repo:configure --repo owner/name --allow-host registry.npmjs.org
pnpm repo:configure --repo owner/name --disallow-host registry.npmjs.org
```

`--repo owner/name` is required, plus at least one of `--allow` and `--disallow` (each repeatable), `--checks-file`, `--run-cap` and `--monthly-budget`. The repo must already be known to the factory, through the install above. Logins are stored in lower case. `checks.json` is an array of at most 10 checks, for example `[{ "name": "test", "command": "pnpm test" }]`: a name of lower-case letters, digits and hyphens, and a command of up to 2000 characters. It replaces the stored list, and `[]` clears it. `--run-cap` and `--monthly-budget` take an amount in the repo's currency (USD today), or `default` to go back to the factory's default ([Spending limits](#spending-limits)); the CLI checks only that the amount is a number, and the API refuses a run cap outside $0.25 to $100 and a monthly budget outside $0.01 to $1000, in whole cents. The command prints the resulting allowlist, checks, run cap and monthly budget.

A repository can also list files only a person may change, in `.github/factory-protected-paths`: one path a line, `#` for comments, a trailing `/` for a directory. A run that changes one fails with "The agent changed a protected file". The list is read from the commit the run started from, and the agent cannot edit it, since nothing under `.github/` can be changed by a run. It is not shown to the agent, so say in the repository's `CLAUDE.md` that the list exists.

A ticket queued by a label carries no SIMULATED badge, and the simulated worker never takes it: it stays Queued until a headless worker runs (see [The headless agent](#the-headless-agent)). That worker runs the stored check commands as `sh -c` in a throwaway Docker container on the checkout, with network access and no environment. Store only commands you are willing to run that way.

To check the whole path by hand, follow [the manual acceptance walkthrough](docs/agent_docs/testing.md#github-intake-a-manual-acceptance-walkthrough).

Known limits:

- A login with an underscore (an Enterprise Managed User) is refused with a 400, because it does not match GitHub's login pattern; so is anything else GitHub's own patterns would not allow.
- An installation is accepted only when its account's login is `FACTORY_GITHUB_OWNER`. An installation on any other account, including an organisation you belong to, is ignored. If you do set an organisation's login as the owner, the allowlist starts with that login, which no person matches, so add people with `pnpm repo:configure --allow`.
- A bot (`app[bot]`) cannot be put on the allowlist, so a label it adds is ignored. The one exception is the factory's own App, accepted when `GITHUB_APP_SLUG` is set (see [Telegram bot](#telegram-bot)); every other bot is still ignored.
- The daily cap is 20 runs per repo in the last 24 hours. It is counted before the run is inserted, so deliveries racing each other can pass it by a few.
- Closing a failed ticket's issue on GitHub moves the ticket to a Closed stage and off the board, with GitHub's reason (completed, not planned, duplicate) as fixed text on its timeline. Reopening the issue returns it to Failed and starts no run. A close during a run is remembered: the stage stays, and a later failure ends in Closed. Try again, Stop and Request changes do nothing on a closed ticket; the label queues it again, and merging its pull request moves it to Done.
- Without a headless worker running, tickets queued by a label stay Queued. A `failed` or closed ticket labelled again is queued again, and a label on a ticket that already has an active run is recorded as a duplicate and starts nothing.
- GitHub's signature is not guaranteed to survive smee.io. It forwards a re-serialised copy of the body, not the bytes GitHub signed, so an `issues` payload that serialises differently (for example an issue title with `<`, `&` or an emoji) can be refused with a 401. No test covers this: check it by hand with step 4 of the walkthrough, and if it fails, change the tunnel rather than the signature check.

## The headless agent

With `AGENT=claude-headless` a worker takes the runs a `factory` label queued. For each one it clones the repo, runs Claude Code in a Docker container on the checkout, runs the stored checks in separate containers, pushes `factory/issue-<n>` (one branch per issue), opens a pull request, asks `FACTORY_GITHUB_OWNER` to review it and moves the card to Review. Merging the pull request moves the ticket to Done, and closing it without merging to Failed. The simulated worker never takes these runs, and this worker never takes simulated or `/factory` ones. The agent never holds the model key: the worker keeps it and runs a metering proxy, the container gets a per-run stand-in, and the tokens and cost of each run are recorded as the calls pass (see [What it costs](#what-it-costs)).

**It has run for real only before the repair loop.** The tests use a fake container, a fake `docker` and a fake GitHub. Four real runs are recorded in [`testing.md`](docs/agent_docs/testing.md#manual-acceptance-headless-agent) (the agent image, the `claude -p` flags, the patch export and the metering proxy, against a throwaway repo), and the factory's cost matched Claude Code's own `total_cost_usd`. They ran on the old layout, with one session per run and a branch named for the run. The repair loop has not run for real, "Try again" has run only through its API, and no price has been checked against a provider's bill. Work through [the manual acceptance list](docs/agent_docs/testing.md#manual-acceptance-headless-agent) on a private test repo before relying on it.

### Set up

1. Finish [GitHub intake](#github-intake), including `FACTORY_API_TOKEN` and the stored checks for the repo (a repo with no checks fails the run before it starts). Save the App's private key where only you can read it.
2. Build the agent image. It needs the network and produces `agent-factory-agent:3`. Build it again after pulling a change to `docker/agent.Dockerfile`, `docker/agent-watchdog.sh` or `apps/api/src/gate/`: the agent's command starts with the watchdog script, which only a current image has:

   ```bash
   pnpm agent:image
   ```

3. Add these to `.env` (`.env.example` explains each):

   | Variable                           | Value                                                                                                                                                                                                                                           |
   | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `AGENT`                            | `claude-headless`                                                                                                                                                                                                                               |
   | `GITHUB_APP_ID`                    | The App id, a positive integer                                                                                                                                                                                                                  |
   | `GITHUB_APP_PRIVATE_KEY_PATH`      | The `.pem`, read as written: a leading `~` is not expanded                                                                                                                                                                                      |
   | `FACTORY_ANTHROPIC_API_KEY`        | One of the two model keys: an Anthropic API key. Use a dedicated key with a low spend limit. The agent has a shell and can spend through the proxy                                                                                              |
   | `FACTORY_OPENROUTER_API_KEY`       | The other: an OpenRouter key. Set exactly one of the two; both set, or neither, stops the worker at start. A bare `OPENROUTER_API_KEY` is ignored                                                                                               |
   | `FACTORY_AGENT_MODEL`              | Optional, for example `claude-sonnet-5-5`: the model the agent is pinned to. Lower-case letters, digits, dots and hyphens. Unset leaves Claude Code's default                                                                                   |
   | `FACTORY_MODEL_PROXY_BIND_HOST`    | Optional, default `127.0.0.1`: the one interface the metering proxy listens on. `0.0.0.0` and `::` are refused                                                                                                                                  |
   | `FACTORY_MODEL_PROXY_CONNECT_HOST` | Optional, default `host.docker.internal`: the name the network gate uses to reach that proxy                                                                                                                                                    |
   | `FACTORY_WORKSPACES_DIR`           | Optional, default `~/.agent-factory/workspaces`: where clones and run logs go. Absolute, or starting with `~/`. The Docker VM must be able to mount it (under Colima, through its `mounts`), because the agent's control directory is inside it |

   The model key stays in the worker: the proxy swaps it in on the way out and the container never sees it. The API reads `.env` too and must see `AGENT=claude-headless` and the same `FACTORY_WORKSPACES_DIR` to serve run logs; without them every "View log" link is a 404. With `AGENT=simulated` the headless variables (all of the above except `AGENT`) are ignored.

4. After pulling, run `pnpm db:migrate`: the lease column comes from `20261211000001_run_lease.ts`, and a worker on the older schema fails at its first claim; the usage columns come from `20261214000001_run_usage.ts`; the budget columns come from `20261218000001_budgets.ts`, and a worker on the older schema fails at its first reserve.
5. Start it, with `pnpm dev` and `pnpm smee` running:

   ```bash
   AGENT=claude-headless pnpm worker    # or set AGENT in .env; WORKER_ID=name gives it a readable id prefix
   ```

   A shell value beats `.env`, so `AGENT=simulated pnpm worker` still starts a simulated worker.

### What you see

The card goes Queued, In progress, then Review with a link to the pull request. The timeline lists the files the agent read and edited, one line per check and `Pull request #<n> opened`; none of it is SIMULATED. A failed run ends with a fixed message (`Check "test" failed (exit 1)`, `The agent changed nothing`, `Publishing to GitHub failed`) and the ticket page offers "View log" and the path of the kept checkout. The log, `<FACTORY_WORKSPACES_DIR>/<instance id>/run-<runId>/run.log`, is where the detail lives: the timeline never carries agent, git or GitHub error text. The log redacts the model key, the run's stand-in credential, the App's private key, the webhook secret, the API token and anything shaped like a token before it is written.

The board has a strip of repository budgets above its columns, and a card shows `$0.43 of $2.00 this run` beside its usage line ([Spending limits](#spending-limits)). A run stopped by a limit ends with a fixed message such as `The run reached its $2.00 spending limit`.

A failed check or a failed agent session starts another agent session, which is told what failed: up to 3 per run, counted across claims and shown as `2 of 3 sessions` on the card and the ticket page. A run that uses them up fails with `Gave up after 3 agent sessions`. An issue keeps one branch and one pull request, so on a failed ticket "Try again" (on its card and on the ticket page) queues a new run that publishes onto them. Only a ticket whose last run was the headless agent's can be tried again.

### Request changes

Submit a review with **Request changes** on a factory pull request and the ticket goes back to Queued. The agent starts from the pull request's current code, your own commits included, reads the review, its line comments and the comments of allowed senders, and adds one commit to the same pull request. Every headless run also reads the issue's comments from allowed senders. Each round is a new run with its own run cap.

- A failed round is retried by "Try again" or by adding the label again.
- To start over, close the pull request: the next run starts from the default branch, so your commits stay only in the branch's history. If the branch's last commit is your own, that run is refused before it spends anything; delete the branch to get past it.
- A run with no review is refused before it spends anything while the tip of an open pull request was pushed by a review round or a conflict run, for example after you close and reopen it.
- If the branch moved after your review, request changes again.
- A review that asks to undo every change counts as the agent changing nothing.
- A review on a closed pull request is ignored.

### Resolve conflicts

A ticket in Review whose pull request conflicts with the default branch (the **Merge conflicts** badge) can be sent back to the agent. There is no button yet, on the dashboard or in Telegram, so call the API:

```bash
curl -X POST -H "Authorization: Bearer $FACTORY_API_TOKEN" \
  http://127.0.0.1:3000/api/tickets/<ticket id>/resolve-conflicts
```

The ticket goes to Queued. The worker merges the default branch into the pull request's code as it is, your own commits included, the agent resolves the conflict markers, and after the usual checks the worker pushes one merge commit to the same pull request. It is a new run with its own run cap, and it calls the model even if the merge turns out clean.

- Refused at once: no conflict to resolve (or the ticket is not in Review, or its last run was not the headless agent's), a run already active, the repo not connected, or the daily run limit reached.
- The run fails before any agent starts when the pull request is closed, a conflict is in a binary, deleted or renamed file, or the merged result touches `.github/` or a protected path. Resolve those by hand.
- A conflict marker left in the code fails that agent session. If the branch moves while the run works, nothing is pushed.
- "Try again" on a failed conflict run repeats it. If the pull request was closed or merged meanwhile, it starts fresh.
- The agent can drop one side and still pass the checks, so review the result before merging.

### What it costs

Every ticket whose agent has started shows a usage line on its card, in the table's Usage column and on the ticket page, for example `≥ 12K tokens · ≥ $0.42 · running`. The tokens are input, output and cache reads and writes added together, counted by the worker's proxy as the calls pass, and the cost comes from the factory's own price table, not from the provider's bill. `≥` means a lower bound: a call could not be counted, or the worker stopped before it saved the final totals, so the real figure is at least this. `cost unknown` means a call used a model the price table does not list; its tokens are still counted. `running` means the agent is still working and the figure will grow. A ticket with several runs shows their sum. The ticket page has a table titled "Runs" with one row per run: tokens by kind, calls, the models used, cost, billing and a state of `running`, `at least` or `exact`. A ticket whose agent never started has no usage line. The usage is shown and also limited, see [Spending limits](#spending-limits); the key's own spend limit stays the backstop.

### Spending limits

Every repo has a **run cap** (default $2) and a **monthly budget** (default $25, per calendar month in UTC). Each agent session reserves its share of both before it starts: the run's remaining cap split over the sessions it has left, never less than $0.25 while the cap has that much, and cut to what the month has left. The worker's proxy meters the session against that allowance, lowers each call's output tokens to what the allowance left can pay for, and refuses the agent's next call once the cost reaches it; the settled cost then goes against the run and the repo. Five things end a run or a session, each with a fixed message and no agent text on the timeline:

- `The session reached its share of the run's spending limit`: ends that session, and the next one starts with its patch if it has room.
- `The run reached its $<cap> spending limit`: the last session spent what was left of the cap.
- `Too little of the run's $<cap> spending limit is left for another session`: under $0.25 of the cap is left, so no session can start; some of the cap may be unspent.
- `The repository's monthly budget is used up`: the month leaves under $0.25. A run whose repo is already used up is queued as usual, then fails at its first reserve, after the clone and before any agent starts.
- `The agent's model has no price, so its cost can't be counted`.

The strip shows each repo's spend against its budget (the sessions settled so far, not the one running), with a "used up" note when less than $0.25 is left. Both limits are estimates from the factory's own price table, and a call in flight when the allowance runs out is paid in full, so a session can end a little over its allowance. The reasons and the other limits are in [Limits and budgets](docs/agent_docs/architecture.md#limits-and-budgets). It has run for real once, from a shell, and the cost has not been compared with a provider's bill: see [the acceptance result](docs/agent_docs/testing.md#result-of-the-first-run).

### Stopping, crashes and cleanup

- **Ctrl-C or SIGTERM** stops the container, ends the run in flight as Failed with `Stopped by the operator` and exits. Under `pnpm` one Ctrl-C arrives twice within milliseconds and counts once; a second Ctrl-C more than a second later exits at once with status 130 and leaves the run for the sweep.
- **A worker that dies** (`kill -9`, power loss) stops renewing its run's lease. Once the lease is 2 minutes old, any headless worker's sweep (at its start, then every minute) ends that agent session (`The worker stopped before the run finished`), charges the session's whole reservation to the run and its repo, and queues the run again, until the run's 3 agent sessions are used up; then the sweep fails it with `Gave up after 3 agent sessions`. The usage already saved stays on the run and reads as `≥`. Its container does not wait for that: the worker writes a counter into the container every 5 seconds, and a watchdog inside the container ends the agent after 60 seconds without a change. The watchdog also enforces a hard limit of 32 minutes (the 30-minute run limit plus a 2-minute margin) whether or not the worker is alive.
- **Leftover containers.** Every container the worker starts is labelled with its run and its worker. A headless worker removes the containers of failed, finished, missing and stale runs when it starts and again after a sweep that requeued or failed a run; at start it also removes any labelled with its own id. It only looks at containers of its own instance (the same database name on the same host), so another factory using the same Docker is left alone.
- **Disk.** A succeeded run's checkout is removed and its log kept. A failed run keeps its checkout until the ticket's next run. A headless worker removes run directories older than 7 days when it starts, and only then.

### Known limits

- Everything in the [headless run's known limits](docs/agent_docs/architecture.md#known-limits-of-the-headless-run): among them, a worker killed with SIGKILL leaves its container running for about a minute, and a container can reach services on the host.
- The spending limits are bounded estimates, not a hard stop: see [Spending limits](#spending-limits) and [their known limits](docs/agent_docs/architecture.md#known-limits-of-the-budgets). The model pin is advisory, because Claude Code can still send some calls to a smaller model, and the cost is the factory's own estimate. The rest is in [the usage monitoring's deferred list](docs/agent_docs/architecture.md#deferred).
- The run log route needs no token; it is guarded by the loopback `Host` check and, in the log itself, the redaction. Run the API only on localhost.
- One worker runs one run at a time; run more workers for more.

## Tracing with Langfuse

A headless worker can export one trace per run to a Langfuse on your machine. The ticket page then shows an "Open trace" link beside "View log". Tracing is off until you set the variables below, and a tracing outage never stops or slows a run: the worker logs a fixed message and carries on.

A trace holds ids, numbers, model names, check names and fixed labels, nothing else: each claim, the agent sessions in it (first, restart, retry or repair), every metered model call with its tokens and cost, every check with its exit code, and the publication, with the pull request number and link on the claim. It never holds a prompt, a response, the issue's text, a diff or a log line; for those, the trace links to the run log on this machine. The shape and the rules are in [`architecture.md`](docs/agent_docs/architecture.md#tracing).

The tests use a fake receiver. [The tracing acceptance](docs/agent_docs/testing.md#tracing-manual-acceptance) ran once against a real Langfuse (it passed; two items there need a person looking at Langfuse's web page). It lists what only a real Langfuse can show, and what to do when one of them fails.

### Start Langfuse

```bash
pnpm tracing:up
```

Langfuse is the `tracing` profile in `compose.yaml`: its web server and worker, ClickHouse, MinIO, Redis and a Postgres of its own, separate from the factory's. Only this command starts it. `docker compose up -d --wait postgres` and the tests never do. The first start pulls several GB of images and runs Langfuse's database migrations before the web server answers; the command waits for every service to be healthy, and allows the web server about 10 minutes. Then open http://localhost:3100.

On an 8 GiB Colima VM every service was healthy 16 s after the first start. On a 2 GiB VM it never got there (available memory fell from about 1.6 GB to about 0.1 GB within a minute and the attempt was stopped). If `pnpm tracing:up` times out or reports unhealthy on an 8 GB VM, suspect the probes first (`compose.yaml` explains why the web probe uses `$$HOSTNAME`).

Only the web server publishes a port, on `127.0.0.1:3100`; `LANGFUSE_PORT` in `.env` changes it, and `LANGFUSE_BASE_URL` below must then match. The passwords and secrets in `compose.yaml` are placeholders for an instance reachable from this machine only. Do not point anything on a network at it.

#### Colima memory

Langfuse needs about 4 GB of memory, and Colima's default VM has 2 GiB. When this was first tried on a 2 GiB VM, the web server and worker took it from about 1.6 GB available to about 0.1 GB within a minute of starting. Check the VM before the first start:

```bash
colima list                             # the MEMORY column
colima stop && colima start --memory 8  # raise it; the setting is kept for later starts
```

Raising it restarts every container on the VM, the factory's Postgres included (its data is in a volume and survives), and stops the containers of any run in flight: do it with no worker running. Without Colima, check Docker Desktop's memory limit instead.

### Create a project and keys

Langfuse starts empty, and the compose file creates no project or keys, so each instance has its own.

1. Open http://localhost:3100 and sign up. The account exists only in this Langfuse.
2. Create an organization and a project.
3. In the project's settings, copy the **Project ID**, then create an API key pair. Langfuse shows the secret key once.
4. Add the four variables to `.env` (`.env.example` explains each):

   | Variable              | Value                                                                                                                                                      |
   | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `LANGFUSE_BASE_URL`   | `http://localhost:3100`. The worker exports to `<base>/api/public/otel/v1/traces`, and the API builds the trace links from it. A trailing slash is ignored |
   | `LANGFUSE_PUBLIC_KEY` | The key pair's public key, read by the worker                                                                                                              |
   | `LANGFUSE_SECRET_KEY` | The secret key, read by the worker. It never reaches the agent's container or the proxy, and the run log redacts it                                        |
   | `LANGFUSE_PROJECT_ID` | The project id, read by the API: a link is `<base>/project/<project id>/traces/<trace id>`                                                                 |

5. Restart `pnpm dev` and the worker: both read `.env` when they start.

The worker needs the base URL and both keys, all or none; a partial set stops the process at start. The API needs the base URL and the project id. A headless worker that has the base URL and the project id but no keys also stops at start, because it would otherwise run untraced while the dashboard showed no links. A blank value counts as unset. The exporter also merges `OTEL_EXPORTER_OTLP_HEADERS` and `OTEL_EXPORTER_OTLP_TRACES_HEADERS` from the worker's environment into the headers it sends to Langfuse (its own headers win), so do not leave them set in the shell that starts the worker. Only runs that start after this get a trace: an earlier run, a simulated run and a `/factory` run have no trace and no link. Unset all four and the links disappear; nothing else changes.

### Stop it

```bash
pnpm tracing:down
```

This stops Langfuse and keeps its data; `pnpm tracing:up` starts it again with the same project and keys. Do not use `docker compose --profile tracing down` for it: services with no profile are always enabled, so it also removes the factory's Postgres container.

### Known limits

- The compose pins Langfuse v4.101.0 (its images come from `docker.langfuse.com`, not Docker Hub), in v4's default write mode, `events_only`. In that mode Langfuse's v1 read API for traces (`GET /api/public/traces/<id>`) answers 404; read a trace with `GET /api/public/v2/observations?traceId=<id>&fields=core,basic,time,model,usage,metadata,metrics`. v4's schema migrations cannot be undone, so moving an existing v3 volume to v4 is one way: back the volumes up first.
- The claim span has a made-up remote parent, so it sends `langfuse.internal.is_app_root` to be the trace's root, which v4's trace list filters on by default. That attribute is Langfuse-internal and undocumented; if a future version drops it, a run's trace can vanish from the default list, and the dashboard's "Open trace" link still opens it. The API reports the claim as root; the list itself was not checked in Langfuse's web page.
- A worker killed with SIGKILL never exports the spans still open (the claim and the session it was in), nor the last couple of seconds of finished ones. The requeued run continues in the same trace, whose cost carries a cost-incomplete marker, and the dashboard shows `at least`.
- Langfuse being down costs spans, not runs: a worker queues up to 2048 spans and drops any beyond that, gives up on an export after 5 seconds, and a stop waits at most 5 seconds for the last flush.
- A trace carries the factory's own cost estimate, from the same price table as the dashboard, not a price Langfuse works out. A call whose model is not in the table is sent with no cost and no model name, so Langfuse has nothing to price it from; the acceptance checks that it shows none.

## Telegram bot

An optional second way in, for one person. You message a bot on your phone; it drafts a GitHub issue from your words, creates it when you press a button, and starts the build when you press a second one. It then tells you when a pull request is ready for review, merged, closed or in conflict, and when a run failed, with a Try again button. It is a process of its own, `pnpm telegram`, which you run once. It only connects out to Telegram and GitHub and listens on no port, so it needs no tunnel. A build is the ordinary `factory` label, so [GitHub intake](#github-intake) must work first, with `pnpm smee` running.

The tests use fakes for Telegram and for GitHub's issues API. [The acceptance list](docs/agent_docs/testing.md#telegram-manual-acceptance) is for a real bot and has not been run yet, so expect to fix something. Use a private test repo.

### Set up

1. In Telegram, talk to BotFather, send `/newbot` and keep the token it gives you. Anyone with the token controls the bot: keep it in `.env` only, and revoke it through BotFather if it leaks.
2. Find your numeric Telegram user id. Send your new bot `/start`, then, with the bot not running, read `from.id` in the answer of `https://api.telegram.org/bot<token>/getUpdates` (use your token in place of `<token>`, and do not paste the address anywhere shared). The bot answers only this id, in a private chat.
3. In the GitHub App's settings, change Issues to Read and write, then accept the new permission on the installation (the installation's settings page asks the account owner). Until you do, Create issue answers that GitHub refused. Note the App's slug, the last part of its public address `https://github.com/apps/<slug>`.
4. Add to `.env`, next to the GitHub intake variables (`GITHUB_WEBHOOK_SECRET`, `FACTORY_GITHUB_OWNER`) and `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY_PATH`, which the bot needs as well:

   | Variable                   | Value                                                                                                                                                                                                                |
   | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `TELEGRAM_BOT_TOKEN`       | The token from BotFather                                                                                                                                                                                             |
   | `TELEGRAM_ALLOWED_USER_ID` | Your numeric user id. Set it with the token, or neither                                                                                                                                                              |
   | `GITHUB_APP_SLUG`          | The App's slug. The bot checks at start that it names the App whose key it holds. **The API reads it too**: it lets the webhook accept the App's own label, so restart `pnpm dev` after setting it                   |
   | `FACTORY_DASHBOARD_URL`    | Optional, for example `http://localhost:5173`: adds a ticket link to each notification. Leave it unset unless you read Telegram on this machine: the dashboard is on localhost, and the API refuses any other `Host` |
   | `TELEGRAM_DEFAULT_REPO`    | Optional, `owner/name`: the repo to use until `/repo` picks one, if it is connected                                                                                                                                  |

   With the token set, `pnpm telegram` refuses to start unless the App id, the key path, the slug, the webhook secret and the owner are set too, and says which are missing, by name only. These settings are checked by the bot alone: a mistake in them never stops the API or a worker. Without the two Telegram variables the bot is off, and `pnpm telegram` exits.

5. Start it, with `pnpm dev`, `pnpm smee` and a headless worker running, and run only one: Telegram lets a bot have one long-poll consumer, and a second `pnpm telegram` on the same database exits with a message instead of competing for updates.

   ```bash
   pnpm telegram    # Ctrl-C stops it; it logs `telegram bot started`
   ```

### Using it

Send a message: its first line is the issue's title and the rest is the body. The bot shows a preview for the repo chosen with `/repo`, with Create issue and Cancel. Create issue opens the issue on GitHub as the App and answers with its link; it does not start anything. Start build then adds the `factory` label as the App's bot, GitHub sends the usual `issues` webhook, and the bot answers "Build queued for #N." once the ticket appears (or, after a minute, asks whether `pnpm smee` is running). A press that arrives twice, or twice at once, acts once.

| Command   | What it does                                                                            |
| --------- | --------------------------------------------------------------------------------------- |
| `/repo`   | Lists the connected repositories as buttons; your choice is kept across restarts        |
| `/status` | The selected repo's queued, in-progress and review tickets, as issue numbers and stages |
| `/help`   | The commands                                                                            |

Notifications cover every ticket the factory has, however it was created, and a simulated one starts with `SIMULATED:`. A message that a run failed carries the stored reason, links and a Try again button, which queues a run on the same branch and pull request as the dashboard's button does, and the ticket's timeline then reads `Run queued again from Telegram`. The first start tells nothing about what happened before it; later starts tell what happened while the bot was stopped, once.

When a run is refused a host, the bot asks you with **Allow** and **Deny** buttons. Allow grants the host to that ticket only: a run still going picks it up within a few seconds, and a failed ticket is queued again as Try again would. Deny records the answer. With the bot not running, the request waits.

### What it can see and send

- **Who may act.** Only `TELEGRAM_ALLOWED_USER_ID`, in a private chat, on every message and every button. Anyone else who finds the bot gets no answer, and the bot stores nothing about them; its log has their numeric ids and nothing they wrote.
- **What leaves the machine.** Telegram keeps a bot's chats on its servers and does not end-to-end encrypt them. The bot sends repo names, issue and pull request numbers, stage names, the factory's failure reasons and links, as plain text. A failure reason is fixed text, apart from the name of a check that could not run, which is the name you configured for that repo (`Check "<name>" could not run`). It never sends a ticket's title or body, the agent's output, a check's output or text from git or GitHub. Two exceptions: the draft preview, which repeats your own words back to you (they then go to GitHub as the issue), and the host ask, which carries the host name the agent was refused. The agent chooses that name, so it is the one value it can influence that leaves this way; it is sent only when it is a plain DNS name, at most three per run.
- **The App's key.** The bot signs its own App token with the same private key the headless worker uses, narrowed to one repository and to writing issues. Whoever holds that key can make GitHub send a label as the App, and the webhook accepts it, so keep the key where it is. The worker's own token still asks only for read access to issues.
- **No host unless you allow it.** A run's containers reach the model proxy and the hosts you added with `--allow-host` (port 443, public addresses only), so not this machine's Postgres or API. A repo whose checks install dependencies needs its registry allowed.

### Known limits

- If `pnpm smee` is not running when you press Start build, the label is added but no ticket appears, and the bot says so after a minute. After starting smee, remove the label from the issue and add it again.
- When GitHub's answer to a create or a label is unclear (a timeout, a server error), the bot says it is not sure and does nothing more; look at the issue on GitHub before pressing again.
- Restarting the bot within the minute after Start build loses the "Build queued" message, not the label or the ticket.
- A notification that Telegram answered with an error is not repeated, because Telegram may already have sent it: it can be missing but not doubled. Two cases are sent again on the next pass: Telegram rate limiting the bot (429), and no answer at all (the network was down). The second is tried for ten minutes, then skipped; in the rare case that the connection broke after Telegram took the message, it arrives twice.
- Only a failure message has a Try again button. A message that a pull request was closed without merging has none, though the dashboard can still retry that ticket.
- There is no Explain button yet. A later change (AF-16) adds one on a failure message.
