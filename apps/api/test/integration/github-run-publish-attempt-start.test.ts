import { describe, expect, it } from 'vitest';

import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  claimConfiguredRun,
  finishedMessages,
  readEvents,
  runHeadless,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { CAUSES } from '../support/publish-interruption-fixtures.ts';
import { rejecting } from '../support/publish-retry-fixtures.ts';

// Whatever reaches git or GitHub: the calls a second try would make before its first write.
const callsToGitAndGithub = ({ names }: { names: string[] }) =>
  names.filter((name) => name.startsWith('git'));

describe('workClaimedHeadlessRun: every try is cleared before it starts', () => {
  const db = useMigratedDatabase();

  describe.each(CAUSES)('when $name lands during the wait before the next try', (cause) => {
    it('starts no next try: not even a clone', async () => {
      const controller = new AbortController();
      const claim = await claimConfiguredRun({ db });
      const fake = fakeRunPorts({ git: { pushCommit: rejecting } });
      let callsWhenWaiting = 0;

      const run = await runHeadless({
        db,
        claim,
        fake,
        signal: controller.signal,
        waitBeforeNextAttempt: async () => {
          callsWhenWaiting = callsToGitAndGithub({ names: fake.namesOf() }).length;
          await cause.interrupt({ db, controller });
        },
      });
      const events = await readEvents({ db, ticketId: claim.ticket.id });

      expect(run?.status).toBe(cause.runStatus);
      expect(finishedMessages({ events })).toEqual(cause.finishedMessages);
      expect(callsWhenWaiting).toBeGreaterThan(0);
      expect(callsToGitAndGithub({ names: fake.namesOf() })).toHaveLength(callsWhenWaiting);
    });
  });
});
