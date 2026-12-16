import type { ModelUsage } from '../../../entities/model-usage.ts';

// The proxy reports running totals after every model call, far more often than the database
// should be written. At most one save runs at a time; offers made meanwhile collapse into the
// newest, which is saved next, so the last save always carries the latest totals.
export const createUsageSaver = ({
  save,
}: {
  save: (usage: ModelUsage) => Promise<void>;
}): { offer: (usage: ModelUsage) => void; drain: () => Promise<void> } => {
  let pending: ModelUsage | null = null;
  let saving = false;
  let current: Promise<void> = Promise.resolve();

  const saveUntilEmpty = async (): Promise<void> => {
    try {
      while (pending !== null) {
        const usage = pending;

        pending = null;

        try {
          await save(usage);
        } catch {
          // The save callback has already logged it, and the next offer supersedes this one.
        }
      }
    } finally {
      saving = false;
    }
  };

  return {
    offer: (usage) => {
      pending = usage;

      if (!saving) {
        saving = true;
        current = saveUntilEmpty();
      }
    },
    drain: async () => {
      while (saving) {
        await current;
      }
    },
  };
};
