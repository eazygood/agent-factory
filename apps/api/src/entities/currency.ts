import type { Currency } from '@agent-factory/contracts';

// Prices, caps and charges are added and compared as plain numbers, so a run whose repo or whose
// price table is in another currency must stop here rather than be summed as if it were not. It is
// an invariant the CHECK constraints keep today, not a budget refusal, so it throws.
export const assertSameCurrency = ({
  runId,
  currencies,
}: {
  runId: number;
  currencies: { run: Currency; repo: Currency; price: Currency };
}): void => {
  // Widened: with one supported currency, comparing the narrow types leaves `never` in the message.
  const { run, repo, price }: Record<keyof typeof currencies, string> = currencies;

  if (run !== repo || run !== price) {
    throw new Error(`Run ${runId} mixes currencies: run ${run}, repo ${repo}, prices ${price}`);
  }
};
