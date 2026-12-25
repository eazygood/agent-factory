# Contributing

## Set up

```bash
docker compose up -d --wait postgres   # Postgres on 127.0.0.1
pnpm install
pnpm db:migrate                        # run the migrations
pnpm dev                               # api on :3000, web on :5173
```

Run `pnpm worker` in a second terminal to process queued tickets.

## Before a pull request

```bash
pnpm lint && pnpm format && pnpm typecheck && pnpm test
pnpm test:integration                  # when you touch the API; needs Postgres
```

Branch names look like `AF-<n>_<short_text>`, and commit subjects and PR titles
start with `AF-<n>:`. The default branch is `master`.

## Architecture

Read [`docs/agent_docs/architecture.md`](docs/agent_docs/architecture.md) before
changing code. `CLAUDE.md` has the rules in short.
