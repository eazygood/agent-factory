import type { SessionClosed, SessionRefusal } from '../../src/entities/model-session.ts';
import { EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import type { ModelAccessPort } from '../../src/entities/run-ports.ts';

export const CAP_USD = 2;
export const FIRST_SHARE_USD = CAP_USD / 3;

// What the proxy hands back when a session closes: the calls' known cost, and why it turned a call
// away, if it did.
export const closedWith = ({
  costUsd,
  refusal = null,
  unknownCalls = 0,
}: {
  costUsd: number;
  refusal?: SessionRefusal | null;
  unknownCalls?: number;
}): SessionClosed => ({
  usage: { ...EMPTY_USAGE, modelCalls: 1, unknownCalls, costUsd },
  refusal,
});

// A model session that closes with the next of `closes` and, once they run out, with no cost.
export const scriptedModelAccess = ({
  closes = [],
  openFails = false,
  closeFails = false,
  onOpen = () => undefined,
}: {
  closes?: SessionClosed[];
  openFails?: boolean;
  closeFails?: boolean;
  onOpen?: () => void;
} = {}): ModelAccessPort => {
  const remaining = [...closes];

  return {
    open: () => {
      onOpen();

      if (openFails) {
        throw new Error('the proxy refused a second session');
      }

      return { env: {}, billing: 'api_key', secrets: [] };
    },
    close: () =>
      closeFails
        ? Promise.reject(new Error('the proxy lost the session'))
        : Promise.resolve(remaining.shift() ?? closedWith({ costUsd: 0 })),
  };
};
