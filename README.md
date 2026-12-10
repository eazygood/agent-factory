# Agent Factory

Agent Factory turns issues from connected GitHub repositories into tested, reviewed pull requests. A dashboard shows which agent owns each ticket, what it is doing, and when it needs your input.

Milestone 1 is the local workflow: issue intake, a queue, a **simulated** worker and the dashboard. Everything the worker does is labelled SIMULATED. GitHub intake is in as well (see [GitHub intake](#github-intake)): a `factory` label on an issue queues a ticket, but nothing goes back to GitHub, and those tickets stay Queued until the headless worker arrives in the next PR. The only real agent is a Claude Code session driven by the `/factory` skill (see [Run an issue with Claude Code](#run-an-issue-with-claude-code)).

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

## GitHub intake

A GitHub App watches a repo. When its owner labels an issue `factory`, a signed webhook queues a ticket on the dashboard. GitHub cannot reach `localhost`, so the webhook goes through a [smee.io](https://smee.io) channel and `pnpm smee` forwards it to the API. Use a private test repo while you try this out.

### 1. Create the GitHub App

On the account that will own the factory: Settings, Developer settings, GitHub Apps, New GitHub App.

- **Name and homepage:** anything. The homepage is required but unused.
- **Webhook:** active. The webhook URL is your smee channel, not this machine. Open https://smee.io/new and paste the channel URL it gives you (`https://smee.io/<id>`). Anyone who has the URL can read what passes through the channel, so keep it out of the repo.
- **Webhook secret:** a random string of at least 16 characters, for example `openssl rand -hex 32`. Keep a copy: it goes into `.env` below, and the factory never prints or logs it.
- **Content type:** `application/json`. GitHub Apps send JSON; if your form offers a choice, pick it. The forwarder re-serialises the body as JSON, so no other type survives it.
- **Repository permissions:** Contents: Read and write. Pull requests: Read and write. Issues: Read-only. Metadata: Read-only. Grant nothing else; in particular no Workflows.
- **Subscribe to events:** `issues`, `pull_request`, `installation` and `installation_repositories`, as far as the form lists them. `pull_request` is subscribed for later and ignored today.
- **Where can this App be installed:** only on this account.

The read and write permissions are for the worker that arrives in the next PR. The webhook intake itself never calls GitHub.

### 2. Install it on a test repo

On the App's page, Install App, choose your account and Only select repositories, then the test repo. The factory only hears about the install while the API and `pnpm smee` are running (steps 4 and 5). If they were not, redeliver the `installation` delivery from the App's Advanced tab once they are. Redelivery only helps when the API never received the first attempt: a delivery it answered, even as ignored (for example because `FACTORY_GITHUB_OWNER` was wrong), is stored, and replaying it does nothing. After fixing the owner, reinstall the App on the repo to send a new one. The repo then appears as `connected` (`curl -s localhost:3000/api/repos`).

### 3. Protect the default branch

The App can write to the repo, so require a review before anything lands: on the test repo, Settings, Branches (or Rules), add a rule for the default branch with Require a pull request before merging and 1 required approval.

### 4. Configure `.env`

```bash
cp .env.example .env     # gitignored; every API script loads it, and a variable already set in the shell wins
```

| Variable                | Value                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `GITHUB_WEBHOOK_SECRET` | The webhook secret from step 1                                                     |
| `FACTORY_GITHUB_OWNER`  | The login of the account that owns the App and the installation (case-insensitive) |
| `SMEE_URL`              | The smee channel URL from step 1                                                   |

Set the secret and the owner together: with only one of them the API refuses to start, and with neither GitHub intake is off and the webhook route does not exist. `.env.example` also lists `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_PATH`, `FACTORY_ANTHROPIC_API_KEY` and `FACTORY_WORKSPACES_DIR`; nothing reads them until the headless worker arrives, so leave them commented out. Restart `pnpm dev` after changing `.env`.

### 5. Forward the webhooks

With `pnpm dev` running, in another terminal:

```bash
pnpm smee    # forwards SMEE_URL to http://127.0.0.1:3000/api/github/webhooks; Ctrl-C stops it
```

It prints each forwarded delivery and the status the API answered. Without `SMEE_URL` it exits 1 with `Set SMEE_URL in .env to your smee.io channel`. It forwards to the API's `API_HOST` and `API_PORT` and to nothing else.

### 6. Choose who can trigger a run

A label counts only when the person who added it is on the repo's allowlist. Installing the App puts the owner on it. A refused label (sender not on the list, repo not connected, daily cap reached) is stored and is not retried by GitHub's Redeliver, which answers 200 as a duplicate and creates nothing: after fixing the cause, remove the `factory` label and add it again. To add or remove people, or to store the check commands the worker will run:

```bash
pnpm repo:configure --repo owner/name --allow octocat --allow hubot-fan
pnpm repo:configure --repo owner/name --disallow octocat
pnpm repo:configure --repo owner/name --checks-file ./checks.json
```

`--repo owner/name` is required, plus at least one of `--allow` and `--disallow` (each repeatable) and `--checks-file`. The repo must already be known to the factory, through the install above. Logins are stored in lower case. `checks.json` is an array of at most 10 checks, for example `[{ "name": "test", "command": "pnpm test" }]`: a name of lower-case letters, digits and hyphens, and a command of up to 2000 characters. It replaces the stored list, and `[]` clears it. The command prints the resulting allowlist and checks.

The headless worker is the next PR, so for now a ticket queued by a label stays Queued; no worker takes it, and it carries no SIMULATED badge. When that worker arrives it will run the stored check commands as shell commands on the machine it runs on. Store only commands you would run yourself.

To check the whole path by hand, follow [the manual acceptance walkthrough](docs/agent_docs/testing.md#github-intake-a-manual-acceptance-walkthrough).

Known limits:

- A login with an underscore (an Enterprise Managed User) is refused with a 400, because it does not match GitHub's login pattern; so is anything else GitHub's own patterns would not allow.
- An installation is accepted only when its account's login is `FACTORY_GITHUB_OWNER`. An installation on any other account, including an organisation you belong to, is ignored. If you do set an organisation's login as the owner, the allowlist starts with that login, which no person matches, so add people with `pnpm repo:configure --allow`.
- A bot (`app[bot]`) cannot be put on the allowlist, so a label it adds is ignored.
- The daily cap is 20 runs per repo in the last 24 hours. It is counted before the run is inserted, so deliveries racing each other can pass it by a few.
- Tickets queued by a label stay Queued until the headless worker arrives. A `failed` ticket labelled again is queued again, and a label on a ticket that already has an active run is recorded as a duplicate and starts nothing.
- GitHub's signature is not guaranteed to survive smee.io. It forwards a re-serialised copy of the body, not the bytes GitHub signed, so an `issues` payload that serialises differently (for example an issue title with `<`, `&` or an emoji) can be refused with a 401. No test covers this: check it by hand with step 4 of the walkthrough, and if it fails, change the tunnel rather than the signature check.
