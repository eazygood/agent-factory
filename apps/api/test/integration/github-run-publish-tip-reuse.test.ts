import { describe, expect, it } from 'vitest';

import { buildPublishCommit } from '../../src/managers/github/run-pipeline/publish-commit.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { fakeBranchRemote, TESTED_TREE } from '../support/fake-branch-remote.ts';
import { BASE_COMMIT, fakeRunPorts } from '../support/fake-run-ports.ts';
import { claimConfiguredRun, WORKER } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  PUBLISH_TOKEN,
  claimFollowingRun,
  preparedFor,
  publishClaim,
  publishContext,
} from '../support/publish-branch-fixtures.ts';

const OTHER_TREE = 'cafe'.repeat(10);

const change = { patch: 'diff --git a/x b/x\n', testedTree: TESTED_TREE, reports: [] };

// The tip is reused only when this very run recorded it and it holds the tested tree; any other
// tip is built upon, never pushed as it is.
describe('buildPublishCommit: when the branch tip is not reused', () => {
  const db = useMigratedDatabase();

  it('builds on a commit this run made when its tree is not the tested one', async () => {
    const remote = fakeBranchRemote();
    const claim = await claimConfiguredRun({ db });
    const ownTip = remote.land({ parents: [BASE_COMMIT], tree: OTHER_TREE });

    await runManager.appendPushedCommit({
      db,
      runId: claim.run.id,
      workerId: WORKER,
      commit: ownTip,
    });

    const fake = fakeRunPorts({ git: remote.git });
    const ctx = await publishContext({ db, claim, fake });
    const result = await buildPublishCommit({
      ctx,
      prepared: preparedFor({ claim }),
      change,
      token: PUBLISH_TOKEN,
    });

    expect(result.outcome).toBe('done');
    expect(fake.inputsOf('git.createCommitFromTree')).toHaveLength(1);

    const built = result.outcome === 'done' ? result.value : '';

    expect(built).not.toBe(ownTip);
    expect(remote.commit(built)).toMatchObject({
      parents: [ownTip, BASE_COMMIT],
      tree: TESTED_TREE,
    });
  });

  it('builds on a commit an earlier run made, even with the tested tree', async () => {
    const remote = fakeBranchRemote();
    const first = await claimConfiguredRun({ db });

    await publishClaim({ db, claim: first, remote });

    const earlierTip = remote.tip()!;
    const second = await claimFollowingRun({ db, ticketId: first.ticket.id });
    const fake = fakeRunPorts({ git: remote.git });
    const ctx = await publishContext({ db, claim: second, fake });
    const result = await buildPublishCommit({
      ctx,
      prepared: preparedFor({ claim: second }),
      change,
      token: PUBLISH_TOKEN,
    });

    expect(remote.commit(earlierTip)?.tree).toBe(TESTED_TREE);
    expect(result.outcome).toBe('done');
    expect(fake.inputsOf('git.createCommitFromTree')).toHaveLength(1);

    const built = result.outcome === 'done' ? result.value : '';

    expect(built).not.toBe(earlierTip);
    expect(remote.commit(built)?.parents).toEqual([earlierTip, BASE_COMMIT]);
  });
});
