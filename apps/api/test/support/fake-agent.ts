import { SIMULATED_AGENT_NAME, type CodingAgent } from '../../src/entities/coding-agent.ts';

export const fakeAgent = (overrides: Partial<CodingAgent> = {}): CodingAgent => ({
  name: SIMULATED_AGENT_NAME,
  simulated: true,
  workTicket: () => Promise.resolve({ status: 'succeeded', message: 'Fake agent finished' }),
  ...overrides,
});
