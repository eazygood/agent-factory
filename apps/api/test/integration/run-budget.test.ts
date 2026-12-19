import { describe, expect, it } from 'vitest';

import type { SessionReservation } from '../../src/entities/budget.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  HEADLESS_WORKER,
  OTHER_WORKER,
  readRunRow,
  startHeadlessRun,
} from '../support/run-lease-fixtures.ts';

const FIRST_CAP_USD = 2;
const LATER_CAP_USD = 5;
const RESERVED_USD = 0.5;
const CHARGE_USD = 0.05;
const BUDGET_MONTH = '2026-12';

const RESERVATION: SessionReservation = {
  reservedUsd: RESERVED_USD,
  month: BUDGET_MONTH,
  limitedBy: 'run_cap',
};

describe('run budget writes', () => {
  const db = useMigratedDatabase();

  const owner = async () => {
    const { runId } = await startHeadlessRun({ db });

    return { db, runId, workerId: HEADLESS_WORKER };
  };

  const reservedOwner = async () => {
    const lease = await owner();

    await runManager.recordReservation({ ...lease, reservation: RESERVATION });

    return lease;
  };

  it('snapshot keeps the first cap', async () => {
    const lease = await owner();

    const first = await runManager.snapshotRunCap({ ...lease, capUsd: FIRST_CAP_USD });
    const second = await runManager.snapshotRunCap({ ...lease, capUsd: LATER_CAP_USD });

    expect(first?.budget.capUsd).toBe(FIRST_CAP_USD);
    expect(second?.budget.capUsd).toBe(FIRST_CAP_USD);
    expect((await runManager.findOne({ db, runId: lease.runId }))?.budget.capUsd).toBe(
      FIRST_CAP_USD,
    );
  });

  it('a run starts with no cap, nothing charged and no reservation', async () => {
    const lease = await owner();

    expect((await runManager.findOne({ db, runId: lease.runId }))?.budget).toEqual({
      capUsd: null,
      chargedUsd: 0,
      reservation: null,
    });
  });

  it('reservation and charge round-trip', async () => {
    const lease = await owner();

    const reserved = await runManager.recordReservation({ ...lease, reservation: RESERVATION });

    expect(reserved?.budget.reservation).toEqual(RESERVATION);
    expect(reserved?.budget.chargedUsd).toBe(0);

    const charged = await runManager.recordCharge({ ...lease, chargeUsd: CHARGE_USD });

    expect(charged?.budget.chargedUsd).toBe(CHARGE_USD);
    expect(charged?.budget.reservation).toBeNull();
    expect(await runManager.findOne({ db, runId: lease.runId })).toEqual(charged);
  });

  it('charges add up over sessions', async () => {
    const lease = await owner();

    await runManager.recordReservation({ ...lease, reservation: RESERVATION });
    await runManager.recordCharge({ ...lease, chargeUsd: CHARGE_USD });
    await runManager.recordReservation({ ...lease, reservation: RESERVATION });
    const charged = await runManager.recordCharge({ ...lease, chargeUsd: RESERVED_USD });

    expect(charged?.budget.chargedUsd).toBe(CHARGE_USD + RESERVED_USD);
  });

  it('a charge with no open reservation writes nothing', async () => {
    const lease = await owner();
    const before = await readRunRow({ db, runId: lease.runId });

    expect(await runManager.recordCharge({ ...lease, chargeUsd: CHARGE_USD })).toBeNull();
    expect(await readRunRow({ db, runId: lease.runId })).toEqual(before);
  });

  it('a lost lease writes nothing', async () => {
    const lease = await reservedOwner();
    const before = await readRunRow({ db, runId: lease.runId });
    const stranger = { ...lease, workerId: OTHER_WORKER };

    expect(await runManager.snapshotRunCap({ ...stranger, capUsd: FIRST_CAP_USD })).toBeNull();
    expect(
      await runManager.recordReservation({ ...stranger, reservation: RESERVATION }),
    ).toBeNull();
    expect(await runManager.recordCharge({ ...stranger, chargeUsd: CHARGE_USD })).toBeNull();
    expect(await readRunRow({ db, runId: lease.runId })).toEqual(before);
  });

  it('a finished run is not written to either', async () => {
    const lease = await reservedOwner();

    await runManager.updateOne({ db, runId: lease.runId, status: 'failed' });
    const before = await readRunRow({ db, runId: lease.runId });

    expect(await runManager.snapshotRunCap({ ...lease, capUsd: FIRST_CAP_USD })).toBeNull();
    expect(await runManager.recordCharge({ ...lease, chargeUsd: CHARGE_USD })).toBeNull();
    expect(await readRunRow({ db, runId: lease.runId })).toEqual(before);
  });

  describe('chargeExpiredReservation', () => {
    it('charges the full reservation once', async () => {
      const lease = await reservedOwner();

      const charged = await runManager.chargeExpiredReservation({ db, runId: lease.runId });

      expect(charged?.budget.chargedUsd).toBe(RESERVED_USD);
      expect(charged?.budget.reservation).toBeNull();
      expect(await runManager.chargeExpiredReservation({ db, runId: lease.runId })).toBeNull();
      expect((await runManager.findOne({ db, runId: lease.runId }))?.budget.chargedUsd).toBe(
        RESERVED_USD,
      );
    });

    it('adds to what the run was already charged', async () => {
      const lease = await reservedOwner();

      await runManager.recordCharge({ ...lease, chargeUsd: CHARGE_USD });
      await runManager.recordReservation({ ...lease, reservation: RESERVATION });

      const charged = await runManager.chargeExpiredReservation({ db, runId: lease.runId });

      expect(charged?.budget.chargedUsd).toBe(CHARGE_USD + RESERVED_USD);
    });

    it('returns null for a run with no open reservation', async () => {
      const lease = await owner();
      const before = await readRunRow({ db, runId: lease.runId });

      expect(await runManager.chargeExpiredReservation({ db, runId: lease.runId })).toBeNull();
      expect(await readRunRow({ db, runId: lease.runId })).toEqual(before);
    });

    it('leaves a run that is no longer running alone', async () => {
      const lease = await reservedOwner();

      await runManager.updateOne({ db, runId: lease.runId, status: 'failed' });
      const before = await readRunRow({ db, runId: lease.runId });

      expect(await runManager.chargeExpiredReservation({ db, runId: lease.runId })).toBeNull();
      expect(await readRunRow({ db, runId: lease.runId })).toEqual(before);
    });
  });
});
