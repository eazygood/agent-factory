export const runCapCopy = {
  barLabel: 'Share of the run spending limit used',
  thisRun: ({ cost, cap }: { cost: string; cap: string }) => `${cost} of ${cap} this run`,
};
