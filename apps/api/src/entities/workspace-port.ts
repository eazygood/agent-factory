// One claim's directories, all under `run-<id>/claim-<n>/` except the log, which every claim of
// the run appends to. `controlPath` sits beside the checkouts, never inside one, so nothing the
// agent writes to its checkout can reach it.
export type PreparedWorkspace = {
  // Host-only clone of the default branch; never mounted into a container.
  baseClonePath: string;
  // Mounted into the agent's container; recreated for each session.
  sessionCheckoutPath: string;
  // Mounted into the check containers; recreated for each check run.
  checkCheckoutPath: string;
  publishPath: string;
  controlPath: string;
  logPath: string;
};

// `publish` is the publish clone, which every publish attempt of a claim starts from empty.
export type CheckoutKind = 'session' | 'check' | 'publish';

export type WorkspacePort = {
  // Rejects a `claimNumber` that is not a positive integer before it builds any path. The
  // checkouts, the base clone and the publish clone are left absent for their creator.
  prepare: (input: { runId: number; claimNumber: number }) => Promise<PreparedWorkspace>;
  // Empties one checkout of the claim and recreates it, owner-only; the others stay as they are.
  // The claim must have been prepared: otherwise this rejects and creates nothing.
  resetCheckout: (input: {
    runId: number;
    claimNumber: number;
    checkout: CheckoutKind;
  }) => Promise<void>;
  // Deletes every claim's directories, clones included, and those of the layout from before
  // claims; the run log and anything else in the run directory stay.
  remove: (input: { runId: number }) => Promise<void>;
  // Deletes whole run directories, log included, whose directory is older than `days`. Resolves
  // with how many it removed.
  removeOlderThan: (input: { days: number }) => Promise<number>;
  // A ticket's earlier runs: their whole directories, log included.
  removeForTicketRuns: (input: { runIds: number[] }) => Promise<void>;
};
