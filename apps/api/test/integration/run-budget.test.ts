import type { Currency } from '@agent-factory/contracts';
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

const FIRST_CAP = 2;
const LATER_CAP = 5;
const RESERVED = 0.5;
const CHARGE = 0.05;
const BUDGET_MONTH = '2026-12';
const USD: Currency = 'USD';
const OTHER_CURRENCY = 'EUR' as Currency;

const RESERVATION: SessionReservation = {
  reserved: RESERVED,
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

    const first = await runManager.snapshotRunCap({ ...lease, cap: FIRST_CAP, currency: USD });
    const second = await runManager.snapshotRunCap({ ...lease, cap: LATER_CAP, currency: USD });

    expect(first?.budget.cap).toBe(FIRST_CAP);
    expect(second?.budget.cap).toBe(FIRST_CAP);
    expect((await runManager.findOne({ db, runId: lease.runId }))?.budget.cap).toBe(FIRST_CAP);
  });

  // Only USD passes the check today, so a second stamp in another currency is never allowed to
  // reach the column: were it written, the check would refuse it and fail this test.
  it('keeps the currency stamped with the cap when a later snapshot names another', async () => {
    const lease = await owner();

    const first = await runManager.snapshotRunCap({
      ...lease,
      db,
      cap: FIRST_CAP,
      currency: USD,
    });
    const second = await runManager.snapshotRunCap({
      ...lease,
      db,
      cap: LATER_CAP,
      currency: OTHER_CURRENCY,
    });

    expect([first?.currency, second?.currency]).toEqual([USD, USD]);
    expect(second?.budget.cap).toBe(FIRST_CAP);
  });

  it('a run starts with no cap, nothing charged and no reservation', async () => {
    const lease = await owner();

    expect((await runManager.findOne({ db, runId: lease.runId }))?.budget).toEqual({
      cap: null,
      charged: 0,
      reservation: null,
    });
  });

  it('reservation and charge round-trip', async () => {
    const lease = await owner();

    const reserved = await runManager.recordReservation({ ...lease, reservation: RESERVATION });

    expect(reserved?.budget.reservation).toEqual(RESERVATION);
    expect(reserved?.budget.charged).toBe(0);

    const charged = await runManager.recordCharge({ ...lease, charge: CHARGE });

    expect(charged?.budget.charged).toBe(CHARGE);
    expect(charged?.budget.reservation).toBeNull();
    expect(await runManager.findOne({ db, runId: lease.runId })).toEqual(charged);
  });

  it('charges add up over sessions', async () => {
    const lease = await owner();

    await runManager.recordReservation({ ...lease, reservation: RESERVATION });
    await runManager.recordCharge({ ...lease, charge: CHARGE });
    await runManager.recordReservation({ ...lease, reservation: RESERVATION });
    const charged = await runManager.recordCharge({ ...lease, charge: RESERVED });

    expect(charged?.budget.charged).toBe(CHARGE + RESERVED);
  });

  it('a charge with no open reservation writes nothing', async () => {
    const lease = await owner();
    const before = await readRunRow({ db, runId: lease.runId });

    expect(await runManager.recordCharge({ ...lease, charge: CHARGE })).toBeNull();
    expect(await readRunRow({ db, runId: lease.runId })).toEqual(before);
  });

  it('a lost lease writes nothing', async () => {
    const lease = await reservedOwner();
    const before = await readRunRow({ db, runId: lease.runId });
    const stranger = { ...lease, workerId: OTHER_WORKER };

    expect(
      await runManager.snapshotRunCap({ ...stranger, cap: FIRST_CAP, currency: USD }),
    ).toBeNull();
    expect(
      await runManager.recordReservation({ ...stranger, reservation: RESERVATION }),
    ).toBeNull();
    expect(await runManager.recordCharge({ ...stranger, charge: CHARGE })).toBeNull();
    expect(await readRunRow({ db, runId: lease.runId })).toEqual(before);
  });

  it('a finished run is not written to either', async () => {
    const lease = await reservedOwner();

    await runManager.updateOne({ db, runId: lease.runId, status: 'failed' });
    const before = await readRunRow({ db, runId: lease.runId });

    expect(await runManager.snapshotRunCap({ ...lease, cap: FIRST_CAP, currency: USD })).toBeNull();
    expect(await runManager.recordCharge({ ...lease, charge: CHARGE })).toBeNull();
    expect(await readRunRow({ db, runId: lease.runId })).toEqual(before);
  });

  describe('chargeExpiredReservation', () => {
    it('charges the full reservation once', async () => {
      const lease = await reservedOwner();

      const charged = await runManager.chargeExpiredReservation({ db, runId: lease.runId });

      expect(charged?.budget.charged).toBe(RESERVED);
      expect(charged?.budget.reservation).toBeNull();
      expect(await runManager.chargeExpiredReservation({ db, runId: lease.runId })).toBeNull();
      expect((await runManager.findOne({ db, runId: lease.runId }))?.budget.charged).toBe(RESERVED);
    });

    it('adds to what the run was already charged', async () => {
      const lease = await reservedOwner();

      await runManager.recordCharge({ ...lease, charge: CHARGE });
      await runManager.recordReservation({ ...lease, reservation: RESERVATION });

      const charged = await runManager.chargeExpiredReservation({ db, runId: lease.runId });

      expect(charged?.budget.charged).toBe(CHARGE + RESERVED);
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
