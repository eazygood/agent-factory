# Image for the headless agent. The worker mounts one ticket workspace at /workspace and runs
# `claude -p ...` as uid 1000. Build it with `pnpm agent:image`; the tag is AGENT_IMAGE in
# apps/api/src/entities/run-constants.ts.
FROM node:26-slim

ARG CLAUDE_CODE_VERSION=2.1.336
ARG COREPACK_VERSION=0.36.0
ARG PNPM_VERSION=12.4.2

# The agent's command runs under this watchdog, which stops it when the worker stops feeding it.
COPY --chmod=755 docker/agent-watchdog.sh /usr/local/bin/agent-watchdog

# node:26-slim ships without corepack, so it is installed from npm and pinned. The workspace is
# bind-mounted from the host and owned by another user, so git has to trust every directory.
RUN apt-get update \
  && apt-get install --no-install-recommends -y git ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && npm install --global corepack@${COREPACK_VERSION} @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} \
  && corepack enable \
  && git config --system --add safe.directory '*'

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  DISABLE_AUTOUPDATER=1

# pnpm is prepared as the runtime user so its cache lands in a home the container can write to.
# pnpm 12 fetches its own binary on first run; running it here bakes that in, so a check does not
# download it on every start (8 s, and it failed once).
USER node
RUN corepack prepare pnpm@${PNPM_VERSION} --activate && pnpm --version

WORKDIR /workspace
