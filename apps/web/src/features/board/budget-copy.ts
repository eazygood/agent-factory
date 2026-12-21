export const budgetCopy = {
  regionLabel: 'Repository budgets',
  loading: 'Loading budgets…',
  error: 'Repository budgets could not be loaded.',
  empty: 'No repositories yet, so there are no budgets to show.',
  barLabel: ({ repo }: { repo: string }) => `Share of ${repo}'s monthly budget used`,
  usedUpSuffix: ' · used up',
  spend: ({ spent, budget }: { spent: string; budget: string }) => `${spent} of ${budget}`,
};
