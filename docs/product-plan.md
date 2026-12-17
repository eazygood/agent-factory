# Agent Factory Project Plan

Agent Factory turns issues from connected GitHub repositories into tested, reviewed pull requests. A dashboard shows which agent owns each ticket, what it is doing, and when it needs your input.

The first live milestone is one real GitHub issue moving through implementation and verification to a pull request ready for review. The full product adds multi-agent handoffs, multiple repository connections, and policy-controlled merge.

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

| Step                                          | Build                                                                                                                                                                                                                                                                                             | Acceptance criteria                                                                                                                                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **1. Local workflow and dashboard**           | Persist repositories, tickets, runs, and events. Add a simulated worker, a ticket board, and a timeline.                                                                                                                                                                                          | Submit the same sample twice and see one ticket and one run. Start two workers and verify only one claims it. Refresh the page and confirm the timeline persists.                                                  |
| **2. GitHub intake**                          | Connect one owned test repository. Validate incoming events and deduplicate deliveries.                                                                                                                                                                                                           | Opening a real issue creates a linked ticket. Redelivering the event creates no duplicate. Disconnecting stops new work.                                                                                           |
| **3. First live issue to PR**                 | Run one coding agent, execute configured checks, and publish a linked pull request ready for review. Add a bounded repair loop of up to three agent sessions per run, one branch and one pull request per issue, and a Try again button for a failed ticket. Keep merges manual during the pilot. | A clear issue produces a tested pull request ready for review. A failed check shows up in the timeline and starts a repair session. Retrying a failed ticket or its publication reuses the original branch and PR. |
| **4. Agent handoffs and review**              | Add planning, ticket splitting, independent verification, automated review, and human notifications.                                                                                                                                                                                              | A complex issue becomes linked child tickets. An ambiguous issue produces a specific question. A blocking review finding sends the same PR back to development.                                                    |
| **5. Multiple repositories and merge policy** | Add repository filters, reconnect behavior, and opt-in auto-merge for eligible changes.                                                                                                                                                                                                           | The same issue number in two repositories creates distinct tickets. Disconnecting one repo leaves the other active. A new commit requires fresh verification before merge.                                         |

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
