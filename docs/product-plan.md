# Agent Factory Project Plan

Agent Factory turns issues from connected GitHub repositories into tested, reviewed pull requests. A dashboard shows which agent owns each ticket, what it is doing, and when it needs your input.

The first live milestone, one real GitHub issue moving through implementation and verification to a pull request ready for review, is built; part of its manual acceptance has not run yet. Tracing and spending limits are built too, and hardening comes next; the full product adds multi-agent handoffs, multiple repository connections, and policy-controlled merge.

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

| Step                                          | Status                                                                                                                                                                                                                                                                                                    | Build                                                                                                                                                                                                                                                                                                                                                                                           | Acceptance criteria                                                                                                                                                                                                                                                             |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Local workflow and dashboard**           | Done (AF-1 to AF-7)                                                                                                                                                                                                                                                                                       | Persist repositories, tickets, runs, and events. Add a simulated worker, a ticket board, and a timeline.                                                                                                                                                                                                                                                                                        | Submit the same sample twice and see one ticket and one run. Start two workers and verify only one claims it. Refresh the page and confirm the timeline persists.                                                                                                               |
| **2. GitHub intake**                          | Done (AF-8)                                                                                                                                                                                                                                                                                               | Connect one owned test repository. Validate incoming events and deduplicate deliveries.                                                                                                                                                                                                                                                                                                         | Opening a real issue creates a linked ticket. Redelivering the event creates no duplicate. Disconnecting stops new work.                                                                                                                                                        |
| **3. First live issue to PR**                 | Built (AF-9 to AF-11); manual acceptance incomplete: two concurrent workers, Ctrl-C, the provider's bill and a browser click on Try again (see `docs/agent_docs/testing.md`, Manual acceptance)                                                                                                           | Run one coding agent, execute configured checks, and publish a linked pull request ready for review. Meter every model call through the worker's proxy and show usage and cost per issue. Add a bounded repair loop of up to three agent sessions per run, one branch and one pull request per issue, and a Try again button for a failed ticket. Keep merges manual during the pilot.          | A clear issue produces a tested pull request ready for review. A failed check shows up in the timeline and starts a repair session. Retrying a failed ticket or its publication reuses the original branch and PR. The factory's cost for a run matches the agent's own report. |
| **4. Agent tracing**                          | Built (AF-12); open: a real headless run on Langfuse v4, v4's default trace list seen signed in, and an unpriced call (see `docs/agent_docs/testing.md`, Tracing)                                                                                                                                         | Export traces to a self-hosted tool (Langfuse, Arize Phoenix or OpenLIT) from the worker, with run metadata, linked by ticket, run, agent session and pull request. A trace carries ids, numbers, model names, check names and fixed labels, and links to the redacted run log. Keep tracing off the model key path. Never export raw prompts or responses.                                     | Every agent session can be traced to its ticket, run, cost and pull request. A tracing outage does not stop or slow a run. No prompt, response or secret appears in a trace.                                                                                                    |
| **5. Limits and budgets**                     | Built (AF-14); manual acceptance run once: real runs stopped by their cap, a used-up month and Claude Code's reaction to a refused call were seen. Still open: the cost against the provider's bill, the live meter colours in a browser, and the repair loop (see `docs/agent_docs/testing.md`, Budgets) | Enforce per-run and per-repository budgets at the model proxy: reserve before an agent session starts, settle after. Cap sessions, duration and output tokens. Unknown usage counts against the budget, never as zero.                                                                                                                                                                          | Two concurrent runs cannot together exceed a repository's budget. A run over its limit stops with a fixed timeline message. A worker that lost its lease cannot reserve or settle.                                                                                              |
| **6. Hardening**                              | Planned                                                                                                                                                                                                                                                                                                   | Add container resource limits, dropped capabilities and a read-only root filesystem. Restrict the agent's network to the model proxy. Add kernel-level monitoring (Tetragon or Falco) on a Linux host.                                                                                                                                                                                          | An agent container cannot reach any host except the proxy. A runaway process hits its limits. The native Linux setup is documented and has run.                                                                                                                                 |
| **7. Agent handoffs and review**              | Planned                                                                                                                                                                                                                                                                                                   | First build a versioned evaluation set from the live demo cases below, and run it on the single coding agent as the baseline. Then add planning, ticket splitting, independent verification, automated review, and human notifications, as set out in [Agent roles](#agent-roles-step-7).                                                                                                       | A complex issue becomes linked child tickets. An ambiguous issue produces a specific question. A blocking review finding sends the same PR back to development. The evaluation set runs before and after, and its results are recorded.                                         |
| **8. Multiple repositories and merge policy** | Planned                                                                                                                                                                                                                                                                                                   | Add repository filters, reconnect behavior, and opt-in auto-merge for eligible changes.                                                                                                                                                                                                                                                                                                         | The same issue number in two repositories creates distinct tickets. Disconnecting one repo leaves the other active. A new commit requires fresh verification before merge.                                                                                                      |
| **9. Second coding agent**                    | Planned                                                                                                                                                                                                                                                                                                   | Run Codex behind the same coding agent interface, model proxy and checks.                                                                                                                                                                                                                                                                                                                       | The same issue runs on either agent without changing a manager. Both agents' usage is metered.                                                                                                                                                                                  |
| **10. Model policy and routing evaluation**   | Planned                                                                                                                                                                                                                                                                                                   | Add a model registry with a policy per repository or label. Store one model per agent session and never switch it within the session; optionally escalate a repair session to a stronger model. Use the evaluation set from step 7 to compare always-strong, rule-based and shadow-mode router recommendations (for example Jev). Keep LiteLLM off the key path.                                | An unknown or disallowed model, or one with no price, is refused. Shadow recommendations are recorded and never used. Live routing waits until the evaluation shows a saving at an agreed quality.                                                                              |
| **11. Telegram intake and notifications**     | Planned                                                                                                                                                                                                                                                                                                   | Add a Telegram bot that uses long polling and serves one allowed user. Commands select a repository, create a GitHub issue through the GitHub App so normal intake runs, and start a run as a separate action. Send pull request and failure notifications. Later, draft issues from plain language through the model proxy, and bootstrap a new repository from a template with seeded issues. | Only allowlisted users can act. A repeated Telegram update creates no second issue. Creating an issue and starting a run need separate confirmations. Every action appears on the timeline.                                                                                     |

## Agent roles (step 7)

The direction for step 7, agreed 2026-12-18. It takes the useful parts of a multi-agent runner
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
  refuses to start with a role file that breaks a rule. This builds on step 6's container limits.
- **Evaluation cases per role**, kept beside its configuration, judged against rubrics and never
  against a model's exact wording.
- **Few roles, added only when the evaluation shows a gain.** Start with two. The reviewer, a fresh
  session that never saw the coding agent's reasoning, is the clearest gain. The planner splits
  complex issues and asks about ambiguous ones. A separate verifier waits, because the check runner
  already does most of its job. Extend an existing role before adding a new one.

Out of scope: a router agent, agent-to-agent calls (A2A), conversational entry points, and
splitting one trace's cost across agents.

## First live demo and evaluation

Open a GitHub issue in a small TypeScript repository you own.

> Preserve input order in `mapLimit` even when tasks finish out of order. Keep the existing concurrency limit and add a regression test.

Watch the worker claim the ticket, report its actions, run the checks, and link the pull request. Then try an ambiguous issue and check whether the factory asks for the missing information.

Use these cases as the start of an evaluation set. Add a complex issue that should split and a patch that fails verification. Track verified task completion, missed regressions, false review blockers, human escalations, runtime, and model spend. Run the same cases before and after adding separate planner and reviewer agents.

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
