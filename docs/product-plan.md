# Agent Factory Project Plan

Agent Factory turns issues from connected GitHub repositories into tested, reviewed pull requests. A dashboard shows which agent owns each ticket, what it is doing, and when it needs your input.

The first live milestone, one real GitHub issue moving through implementation and verification to a pull request ready for review, is built; part of its manual acceptance has not run yet. Tracing, spending limits and a Telegram bot are built too. Hardening is built (Allow after a failed run has not run for real); the factory has opened its first pull request on its own repository. Next come fixes for what its own runs showed, the coding agent's role file, and a dashboard redesign; the full product adds multi-agent handoffs with roles defined as files, a main agent the owner talks to from the terminal and Telegram, multiple repository connections, and policy-controlled merge.

## Product workflow

| Stage           | Owner                     | What happens                                                                                                                                                                                                                                                                 |
| --------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Intake          | GitHub integration        | A new GitHub issue automatically creates a linked dashboard ticket.                                                                                                                                                                                                          |
| Triage          | Planning agent            | The agent defines acceptance criteria, asks for clarification, or breaks complex work into smaller tickets with dependencies.                                                                                                                                                |
| Development     | Coding agent              | The agent claims a ready ticket, edits an isolated checkout, and prepares a code change.                                                                                                                                                                                     |
| Verification    | Verifier and check runner | The verifier checks the change against the acceptance criteria. The runner records test, lint, and type-check results for the proposed commit.                                                                                                                               |
| Review          | Review agent or human     | The reviewer checks correctness, defensive security, maintainability, readability, and naming. If the change requires human judgment, the factory sends a notification with the reason and evidence.                                                                         |
| Rework or merge | Workflow service          | Failed checks or blocking review findings send the ticket back to development. The agent updates the same PR and repeats verification and review. The factory escalates when the retry limit is reached. Eligible PRs merge into the default branch under repository policy. |

## Dashboard and repository connections

- **Repository settings.** Connect, disconnect, and reconnect selected repositories independently. Give each repository its own review and merge policy.
- **Factory board.** Filter by repository and see each ticket’s stage, assigned agent, latest recorded action, and last update.
- **Ticket timeline.** See who claimed the ticket, what checks ran, why a change went back to development, and which PR or child tickets are linked.
- **Needs your input.** Show the exact clarification or approval requested, with links to the relevant issue, commit, or check result.
- **Disconnect behavior.** Stop accepting new work and prevent further GitHub writes for that repository. Keep existing PRs and ticket history. On reconnect, let the user choose whether to resume paused work.

## Proposed architecture

Use **TypeScript, Fastify, PostgreSQL, and React**. Start with one API service and one worker. Use a GitHub App for repository access and a separate adapter for the coding agent.

| Component        | Responsibility                                                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| API              | Receive GitHub events, manage repository connections, and serve dashboard data.                                                     |
| Workflow service | Own ticket state, job claims, agent handoffs, retries, approvals, and GitHub writes.                                                |
| Worker           | Run agents and checks in isolated workspaces with explicit tool permissions and execution limits.                                   |
| PostgreSQL       | Store repository settings, tickets, runs, and timestamped events. Identify tickets by stable GitHub repository ID and issue number. |
| Dashboard        | Render the board and timeline from recorded events. Poll for updates in the first version.                                          |

Keep GitHub credentials in the integration service. Record observable actions and check results in the timeline, with sensitive values redacted. Associate verification and approval with the specific PR commit so a new push gets checked again.

## Implementation milestones

| Step                                           | Status                                                                                                                                                                                                                                                                                                    | Build                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Acceptance criteria                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Local workflow and dashboard**            | Done (AF-1 to AF-7)                                                                                                                                                                                                                                                                                       | Persist repositories, tickets, runs, and events. Add a simulated worker, a ticket board, and a timeline.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Submit the same sample twice and see one ticket and one run. Start two workers and verify only one claims it. Refresh the page and confirm the timeline persists.                                                                                                                                                                                                                                                                     |
| **2. GitHub intake**                           | Done (AF-8)                                                                                                                                                                                                                                                                                               | Connect one owned test repository. Validate incoming events and deduplicate deliveries.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Opening a real issue creates a linked ticket. Redelivering the event creates no duplicate. Disconnecting stops new work.                                                                                                                                                                                                                                                                                                              |
| **3. First live issue to PR**                  | Built (AF-9 to AF-11); manual acceptance incomplete: two concurrent workers, Ctrl-C, the provider's bill and a browser click on Try again (see `docs/agent_docs/testing.md`, Manual acceptance)                                                                                                           | Run one coding agent, execute configured checks, and publish a linked pull request ready for review. Meter every model call through the worker's proxy and show usage and cost per issue. Add a bounded repair loop of up to three agent sessions per run, one branch and one pull request per issue, and a Try again button for a failed ticket. Keep merges manual during the pilot.                                                                                                                                                                                                                                                                                                                | A clear issue produces a tested pull request ready for review. A failed check shows up in the timeline and starts a repair session. Retrying a failed ticket or its publication reuses the original branch and PR. The factory's cost for a run matches the agent's own report.                                                                                                                                                       |
| **4. Agent tracing**                           | Built (AF-12); open: a real headless run on Langfuse v4, v4's default trace list seen signed in, and an unpriced call (see `docs/agent_docs/testing.md`, Tracing)                                                                                                                                         | Export traces to a self-hosted tool (Langfuse, Arize Phoenix or OpenLIT) from the worker, with run metadata, linked by ticket, run, agent session and pull request. A trace carries ids, numbers, model names, check names and fixed labels, and links to the redacted run log. Keep tracing off the model key path. Never export raw prompts or responses.                                                                                                                                                                                                                                                                                                                                           | Every agent session can be traced to its ticket, run, cost and pull request. A tracing outage does not stop or slow a run. No prompt, response or secret appears in a trace.                                                                                                                                                                                                                                                          |
| **5. Limits and budgets**                      | Built (AF-14); manual acceptance run once: real runs stopped by their cap, a used-up month and Claude Code's reaction to a refused call were seen. Still open: the cost against the provider's bill, the live meter colours in a browser, and the repair loop (see `docs/agent_docs/testing.md`, Budgets) | Enforce per-run and per-repository budgets at the model proxy: reserve before an agent session starts, settle after. Cap sessions, duration and output tokens. Unknown usage counts against the budget, never as zero.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Two concurrent runs cannot together exceed a repository's budget. A run over its limit stops with a fixed timeline message. A worker that lost its lease cannot reserve or settle.                                                                                                                                                                                                                                                    |
| **6. Telegram intake and notifications**       | Built (AF-15), pending manual acceptance (see `docs/agent_docs/testing.md`, Telegram)                                                                                                                                                                                                                     | Add a Telegram bot, a separate process (`pnpm telegram`) that long-polls for one allowed user and only calls out. `/repo` selects a repository; a plain message becomes an issue preview, and Create issue opens it through the GitHub App; Start build adds the `factory` label as a second action, so normal intake runs. Send pull request and failure notifications from the stored events, with Try again on a failure. Later, draft issues from plain language through the model proxy, and bootstrap a new repository from a template with seeded issues (now [graduation](#product-work), done only on the owner's request). A follow-up, AF-16, adds an Explain button on a failure message. | Only the allowed user can act. A repeated Telegram update or button press creates no second issue and adds no second label. Creating an issue starts no build. A pull request ready for review and a failed run each send one message, and Try again queues the failed ticket onto the same branch and pull request. Starting a build shows on the timeline as a ticket labelled by the App's bot, and Try again as actor `telegram`. |
| **7. Hardening**                               | Built (AF-18), with asking the owner for a host over Telegram; Allow after a failed run has not run for real. Tetragon or Falco moved to step 15 (2026-12-22)                                                                                                                                             | First run the open manual acceptance of steps 3 to 6 on a throwaway repository, as the baseline the limits are compared with. Add container resource limits (CPU, memory, processes), dropped capabilities and a read-only root filesystem. Restrict the agent's network to the model proxy, with no route to the host's Postgres or API. Decide how dependencies install once the network is cut: before the agent starts, or through an allowlisted registry.                                                                                                                                                                                                                                       | An agent container cannot reach any host except the proxy, and a test shows it cannot reach the host's Postgres or API. A runaway process hits its limits. The baseline acceptance runs again after the change with the same results.                                                                                                                                                                                                 |
| **8. The factory on its own repository**       | Built (AF-19); a real run from a labelled issue opened a pull request on 2026-12-25. Open: the same from a Telegram message, and a real run refused for changing a protected file                                                                                                                         | Connect agent-factory itself like any other repository, with Telegram as the way in. Protect `master` outside the factory first: branch protection with a required human approval. Configure its checks: install, lint, format, typecheck and unit tests. The integration tests need Postgres, which a check container does not get, so the owner runs them on a pull request that touches the API. Security code (the proxy, the container arguments, budgets) and migrations stay human-written: a run that changes a file listed in `.github/factory-protected-paths` fails. Merges stay manual, and a merged change reaches a running worker only after a restart.                                | The factory opens a pull request on its own repository from a Telegram message. That pull request cannot merge without the owner's approval. A run on its own repository cannot reach the factory's database or API.                                                                                                                                                                                                                  |
| **Request changes (AF-22)**                    | Built; a real round has not run (see `docs/agent_docs/testing.md`, Request changes round)                                                                                                                                                                                                                 | A review with Request changes on a factory pull request sends the ticket back to the agent, which builds on the pull request's current code and reads the review and the issue comments. Needed before step 9.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Resolve conflicts (AF-25)**                  | Built, with buttons on the dashboard and in Telegram; a real run resolved a conflict                                                                                                                                                                                                                      | On request, the factory merges the default branch into a conflicting factory pull request, the agent resolves the markers, and one merge commit is pushed to the same pull request.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Fix failed checks (AF-26)**                  | Built (AF-26 for the schema, then factory issues #55, #56 and #57)                                                                                                                                                                                                                                        | When GitHub's checks fail on a factory pull request, the dashboard and Telegram say so. **Check and fix tests** starts a run that finds the cause, fixes it on the same pull request when it can, and explains it in a pull request comment that Telegram also shows. Needed before step 9.                                                                                                                                                                                                                                                                                                                                                                                                           |
| **9. Real issues and the evaluation set**      | In progress: 15 real issues have run and outcomes are recorded (AF-28). The evaluation set waits until just before step 11's reviewer (decided 2026-12-31). Replaces persistent memory, which is [deferred](#persistent-memory-deferred)                                                                  | Give the factory 5 to 10 real issues on its own repository, the first from Telegram, and record what goes wrong in each run. Turn a lesson that will apply again into a line in `CLAUDE.md`, reviewed like any change. Next, fix what those runs showed: sessions that reach their share of the spending limit, and clone or publish failures. Just before the first change that can alter quality (the reviewer, or a new model or prompt), build a versioned evaluation set from those issues and the live demo cases below, and run it on the single coding agent as the baseline.                                                                                                                 | Every run has a recorded outcome: the result, agent sessions, cost and the cause of a failure. The evaluation set can be run again from a fixed commit, and its baseline results are recorded.                                                                                                                                                                                                                                        |
| **10. Dashboard redesign**                     | Planned (agreed 2026-12-22; can run in parallel from step 7, since it does not touch the worker)                                                                                                                                                                                                          | Produce three visual concepts and choose one: a dark, dense, technical interface. Redesign the screens that exist (board and runs, ticket timeline, budgets and costs, traces). Screens for agent roles and model routing come with their steps. Bind every view to existing API fields; add an endpoint only for a new feature.                                                                                                                                                                                                                                                                                                                                                                      | The board, timeline, usage, budgets, trace links, Try again and the conflict badge all still work. Every screen has empty, loading and error states and works from the keyboard. No screen shows a number the API did not return.                                                                                                                                                                                                     |
| **11. Agent handoffs and review**              | Planned                                                                                                                                                                                                                                                                                                   | The evaluation set of step 9 is built after the first ticket and before the reviewer, as the baseline. Add planning, ticket splitting, independent verification, automated review, and human notifications, as set out in [Agent roles](#agent-roles-step-11). The first ticket moves the coding agent's hard-coded settings into `agents/coder/` with no change in behaviour (see [Role files](#role-files)); the reviewer and the planner follow as folders of their own.                                                                                                                                                                                                                           | A complex issue becomes linked child tickets. An ambiguous issue produces a specific question. A blocking review finding sends the same PR back to development. The evaluation set runs before and after, and its results are recorded. A test shows the coding agent run from `agents/coder/` gets the same tools, limits, model and instructions as before the move, and every run records the version of the role it ran.          |
| **Main agent**                                 | Planned (agreed 2026-12-30). The terminal phase can start any time; the Telegram phase waits for the approval loop of #50                                                                                                                                                                                 | One conversational agent the owner talks to: it answers questions about tickets, runs and pull requests, researches on the web, and starts work only by drafting a ticket. Terminal first, as a skill beside `/factory`; Telegram second. Its first capability is [product work](#product-work): an idea becomes a PRD and ADRs in a private `product-brain` repository, and becomes a new repository only on request. See [Main agent](#main-agent).                                                                                                                                                                                                                                                 | From the terminal, the owner asks why a ticket failed and gets an answer drawn from its run, and asks for a feature and gets an issue preview that starts no build. In Telegram, the agent's spend is metered and capped like a run's, and no agent text reaches Telegram that the owner did not ask for.                                                                                                                             |
| **12. Multiple repositories and merge policy** | Planned                                                                                                                                                                                                                                                                                                   | Add repository filters, reconnect behavior, and opt-in auto-merge for eligible changes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | The same issue number in two repositories creates distinct tickets. Disconnecting one repo leaves the other active. A new commit requires fresh verification before merge.                                                                                                                                                                                                                                                            |
| **13. Second coding agent**                    | Planned                                                                                                                                                                                                                                                                                                   | Run Codex behind the same coding agent interface, model proxy and checks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | The same issue runs on either agent without changing a manager. Both agents' usage is metered.                                                                                                                                                                                                                                                                                                                                        |
| **14. Model policy and routing evaluation**    | Planned                                                                                                                                                                                                                                                                                                   | Add a model registry with a policy per repository or label. Store one model per agent session and never switch it within the session; optionally escalate a repair session to a stronger model. Use the evaluation set from step 9 to compare always-strong, rule-based and shadow-mode router recommendations (for example Jev). Keep LiteLLM off the key path.                                                                                                                                                                                                                                                                                                                                      | An unknown or disallowed model, or one with no price, is refused. Shadow recommendations are recorded and never used. Live routing waits until the evaluation shows a saving at an agreed quality.                                                                                                                                                                                                                                    |
| **15. Kernel-level monitoring**                | Planned (split from step 7 on 2026-12-22; needs a native Linux host)                                                                                                                                                                                                                                      | Add kernel-level monitoring (Tetragon or Falco) of the agent containers on a native Linux host.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | The native Linux setup is documented and has run. A process in an agent container that opens a forbidden file or connection is reported.                                                                                                                                                                                                                                                                                              |
| **16. Self-evolving platform**                 | Planned (idea recorded 2026-12-19; needs step 8 and the merge policy of step 12)                                                                                                                                                                                                                          | Build on step 8, where the factory already opens pull requests on its own repository: let it change itself under a policy it cannot edit. Enforce that policy outside the factory: branch protection, CODEOWNERS, and a deploy pipeline the factory's GitHub App has no permission to touch. Add self-diagnostics (the investigating agent pointed at the factory's own failures and traces), self-evaluation (the evaluation set runs on every change to a role or prompt) and self-optimization as suggestions a human accepts. Rollback is a separate pipeline step. See [Self-change policy](#self-change-policy-step-16).                                                                        | A change to a policy file, an agent permission or a database migration cannot merge without a human approval the factory cannot give. The factory's token cannot push to a protected path or start a deploy. A bad release is rolled back with the factory down, and the previous version runs against the migrated database. Every self-change is an ordinary ticket and pull request on the timeline.                               |

## Persistent memory (deferred)

Deferred on 2026-12-26. At that point the factory had done one run on its own repository, which
passed in its first agent session, so there was no repeated mistake for memory to fix. For now
`CLAUDE.md` is the memory: every session reads it, and a person reviews each line.

Come back to it when either is true:

- the same kind of mistake shows up in about three runs, or
- `CLAUDE.md` grows too long to be useful.

The direction agreed on 2026-12-22 still holds for that day. The timeline and the traces record what
happened; memory keeps what an agent should know next time, scoped to one repository.

- **Run summaries first.** A short record per run, linked to its repository, issue, run, agent
  session and commit. It sits beside GitHub and the run tables and never replaces them.
- **Its own table, not the timeline.** A summary holds text the agent and the issue shaped, so it
  follows the run log's redaction, never the timeline's fixed messages.
- **Scoped retrieval.** PostgreSQL full-text search over one repository's memories. A session gets
  summaries first and fetches detail within a token budget. Add pgvector only if the evaluation
  shows full-text search missing what it needs.
- **An asynchronous observer.** It turns redacted events into candidate memories in idempotent jobs
  with a bounded cost, off the run's path, so its failure never stops a run.
- **A verification lifecycle.** A memory is candidate, verified, rejected or superseded, and a code
  change it depends on invalidates it.
- **Memory is untrusted input.** It reaches the agent as context, never as an instruction, a policy
  or a permission, because an issue or an agent's output can plant it.
- **Measured, not assumed.** The evaluation set runs with and without memory: repeated mistakes,
  stale-context errors, runtime and cost.

Out of scope until the evaluation shows a gain: memory shared across repositories, an MCP server
for memory, and a global library of practices.

## Self-change policy (step 16)

The risk in a self-updating factory is that it could change its own running infrastructure without
control. So the rules that decide what it may change sit outside it, and it can read them but not
edit them. The idea came from the owner on 2026-12-19; the table is theirs, tightened here.

| Change                               | Rule                                                               |
| ------------------------------------ | ------------------------------------------------------------------ |
| Dashboard                            | Standard review                                                    |
| Business logic                       | Tests and review                                                   |
| Database migrations                  | Human approval                                                     |
| Agent permissions                    | Mandatory human approval                                           |
| Security policy and the policy files | Protected paths: no merge without a human code owner               |
| Deployment                           | An independent CI/CD pipeline; the factory cannot start or edit it |
| Rollback                             | Independent of the factory, so it works when the factory is down   |

- **Enforce outside the factory.** Branch protection and CODEOWNERS on the repository, and a deploy
  pipeline with its own credentials. A rule the factory could edit is not a rule.
- **Rollback undoes code only.** A migration stays compatible with the previous version
  (expand, then contract), so the old release runs against the new schema.
- **Most of the parts already have a step.** Diagnostics are the Explain agent, evaluation is the
  evaluation set, review is the reviewer role, and the permissions come from step 11's role files.
  Step 8 already protects `master`; this step adds the protected policy paths and the independent
  pipeline around them.

Out of scope: any change the factory makes to its own deploy pipeline, branch protection or
credentials.

## Agent roles (step 11)

The direction for step 11, agreed 2026-12-18. It takes the useful parts of a multi-agent runner
(specialist agents defined as configuration, each with its own permissions and evaluations) and
leaves out the parts that do not fit a fixed pipeline.

- **The workflow decides the next agent, not a model.** The stages run in a known order, so the
  workflow service hands a ticket from one role to the next through its state, with the same claim
  rules as today. No router agent picks who runs next.
- **Handoffs go through the ticket.** Each role reads and writes stored records: acceptance
  criteria, the pull request, review findings. Agents never call each other during a run, so a
  trace holds one agent's session and its cost belongs to that agent alone.
- **A role is configuration.** Each role is a file holding its prompt, model, budget, allowed tools
  and what it may write, behind the existing `CodingAgent` interface. Adding a role does not
  change a manager.
- **Permissions per role, checked at start.** Only the coding agent pushes. The reviewer and the
  planner get a read-only checkout, and the planner may create tickets but not edit code. A worker
  refuses to start with a role file that breaks a rule. This builds on step 7's container limits.
- **Evaluation cases per role**, kept beside its configuration, judged against rubrics and never
  against a model's exact wording.
- **Few roles, added only when the evaluation shows a gain.** Start with two. The reviewer, a fresh
  session that never saw the coding agent's reasoning, is the clearest gain. The planner splits
  complex issues and asks about ambiguous ones, and in a graduated repository it reads the PRD and
  ADRs in `docs/` (see [Product work](#product-work)). A separate verifier waits, because the check runner
  already does most of its job. Extend an existing role before adding a new one.

Out of scope: a router agent, agent-to-agent calls (A2A), and splitting one trace's cost across
agents. A conversational entry point is the [Main agent](#main-agent), which sits in front of the
workflow and never inside a run.

### Role files

Agreed 2026-12-30. Each role is a folder under `agents/` at the repository root, and the folder is
the whole definition:

```text
agents/
  coder/           role.yaml  instructions.md  evals/   (step 11, first ticket)
  reviewer/        role.yaml  instructions.md  evals/   (step 11)
  planner/         role.yaml  instructions.md  evals/   (step 11)
  assistant/       role.yaml  instructions.md           (Main agent)
  product/         role.yaml  instructions.md           (Main agent, Telegram phase)
  web-researcher/  role.yaml  instructions.md           (Main agent, when it needs one)
```

```yaml
# agents/coder/role.yaml, the shape only
runtime: claude-code # step 13 adds codex
model: claude-sonnet-5-5 # step 14 turns this into a policy reference
tools: [Read, Glob, Grep, Edit, Write, Bash]
checkout: write # reviewer and planner: read
may: [push] # planner: [create_ticket]
limits: { maxTurns: 60, timeoutMinutes: 30 }
skills: [] # #24 fills this in
```

- **The first ticket changes no behaviour.** Today the coding agent's tools sit in
  `headless-agent-adapter.ts`, its turn and time limits in `run-constants.ts`, its model in
  `FACTORY_AGENT_MODEL` and its instructions in `agent-prompt.ts`. They move into `agents/coder/`,
  and a test shows the agent gets the same tools, limits, model and instructions before and after.
- **Checked when the worker starts.** A zod schema reads every role; an unknown tool, a field it
  does not know, or a role that pushes from a read-only checkout stops the worker.
- **A role narrows, never widens.** The container, the gate and the proxy still enforce the
  limits; a role file can ask for less than they allow and never for more.
- **What stays in code.** The wrapping of untrusted text (the issue, comments, check output,
  conflict paths) stays in the prompt builder. Only the fixed instructions move to
  `instructions.md`.
- **Each run records its role's version**, so an evaluation compares like with like. That is a
  migration, written by hand.
- **`agents/` is a protected path**, so the factory cannot change its own roles or permissions
  (see [Self-change policy](#self-change-policy-step-16)).
- **Each later step extends the file, not a manager:** step 13 adds a `runtime`, step 14 a model
  policy, #24 the skills a role may load.

## Main agent

Agreed 2026-12-30. One agent the owner talks to, in front of the workflow. It answers questions
about tickets, runs and pull requests, looks things up on the web, and starts work only by drafting
a ticket the owner confirms. Once a ticket exists, the workflow runs it as it does today.

- **Handoffs go through the ticket here too.** The main agent never calls the coding agent, the
  reviewer or the planner. Asking for a feature drafts an issue; Start build stays a separate press.
  Retries, budgets, isolation and the timeline apply unchanged.
- **The web researcher reaches the web and nothing else**: no checkout, no factory API, no GitHub
  token. It is a separate agent so a page it reads cannot steer a tool that writes.
- **Terminal first.** A skill beside `/factory` that reads through the existing API and `gh`,
  with the web researcher as a subagent. It needs no new service, table or dependency, and it shows
  whether the owner uses a main agent enough to build it into Telegram.
- **Telegram second**, after the approval loop of #50, whose Discuss button needs a conversational
  agent. It runs from `agents/assistant/` and needs three things the bot lacks today:
  - **Tools without a route to the API.** Step 7 gives agent containers no route to the host's API
    or Postgres, so the agent's tools are functions the bot process provides, each calling a
    manager.
  - **A metered allowance of its own.** Today the proxy is the worker's and budgets belong to runs
    and repos. A conversation needs a cap, and web search must be priced, since the proxy counts
    tokens only.
  - **A rule for what leaves the machine.** Telegram gets fixed templates today; the main agent's
    answers are model text, so the owner decides what may be sent and the rule is written down
    before the bot sends any.

### Product work

Agreed 2026-12-30. The main agent's first capability is turning an idea into a PRD and ADRs before
an MVP exists, in a conversation the owner stays in while the PRD takes shape, on the laptop or the
phone.

- **Ideas live in a private `product-brain` repository**, one folder per idea:

  ```text
  ideas/<slug>/
    README.md     status: idea → drafting → approved → graduated (or dropped)
    prd.md        ends with "## Open questions"
    research.md   sources the web researcher found
    adr/          NNNN-<slug>.md
    diagrams/  sketches/
    backlog.md    becomes issues on graduation
  ```

- **The draft is the memory.** Each idea has an `idea/<slug>` branch; the agent pulls it before its
  first question and commits and pushes to it without asking (the owner allowed this on
  2026-12-30, for `idea/*` only). Starting on the phone and carrying on at the laptop needs nothing
  else: no table, no session store.
- **Approved means merged.** The last commit sets the status to `approved` and opens a pull
  request; the owner merges it.
- **Terminal first**: a `/product` skill in product-brain's own `.claude/skills/`, with the web
  researcher as a subagent. Nothing in agent-factory changes. The Telegram phase runs it from
  `agents/product/`.
- **Graduation only when asked.** On "graduate `<slug>` from `<owner/template>`" the agent creates
  a private repository from that template, copies the PRD and ADRs to `docs/` and opens the backlog
  as issues. Installing the GitHub App and `repo:configure` stay manual, and so does the `factory`
  label.
- **product-brain is never built.** It has to be connected for the bot to offer it, so it gets an
  ideas-only flag in the Telegram phase; until then the owner never presses Start build there.
  Whether an App installation token can create a repository on a personal account is checked
  before the Telegram phase.

Out of scope: A2A. Add only its server half, with auth, when a caller that speaks nothing but A2A
must submit work; for a single caller a REST route is cheaper.

## First live demo and evaluation

Open a GitHub issue in a small TypeScript repository you own.

> Preserve input order in `mapLimit` even when tasks finish out of order. Keep the existing concurrency limit and add a regression test.

Watch the worker claim the ticket, report its actions, run the checks, and link the pull request. Then try an ambiguous issue and check whether the factory asks for the missing information.

Use these cases as the start of the evaluation set (step 9), with the factory's runs on its own repository from step 8. Add a complex issue that should split and a patch that fails verification. Track verified task completion, missed regressions, false review blockers, human escalations, runtime, and model spend. Run the same cases before and after adding memory, and before and after adding separate planner and reviewer agents.

## First prompt for the AI coding tool

```text
Implement milestone 1 of Agent Factory. Inspect the repository first and reuse
its conventions. For a new project, use TypeScript, Fastify, PostgreSQL, and React.

Build an API, a simulated worker, and a dashboard. Persist repositories, tickets,
runs, and timestamped events. Identify a ticket by repository ID and issue number.
Submitting the same issue twice should produce one ticket and one initial run.

Claim queued runs atomically so two workers cannot own the same run. Have the
simulated worker emit events as it claims the ticket, inspects a file, prepares
an edit, runs a check, and finishes. Clearly label simulated activity.

Show the repository, issue, assigned worker, latest action, and update time on
each card. Clicking a card should show its chronological timeline.

Provide local start commands and a command to submit a sample issue. Verify
duplicate intake, concurrent claiming, and timeline persistence. Report the
checks you ran and their results.
```
