import type { CodingAgent } from '../../src/entities/coding-agent.ts';

export const fakeAgent = (overrides: Partial<CodingAgent> = {}): CodingAgent => ({
  name: 'simulated',
  simulated: true,
  workTicket: () => Promise.resolve({ status: 'succeeded', message: 'Fake agent finished' }),
  ...overrides,
});
