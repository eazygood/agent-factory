const API_ROOT = '/api';

export const apiPaths = {
  repos: `${API_ROOT}/repos`,
  tickets: ({ repoId }: { repoId: number | null }) =>
    repoId === null ? `${API_ROOT}/tickets` : `${API_ROOT}/tickets?repoId=${repoId}`,
  ticket: ({ ticketId }: { ticketId: number }) => `${API_ROOT}/tickets/${ticketId}`,
  retryTicket: ({ ticketId }: { ticketId: number }) => `${API_ROOT}/tickets/${ticketId}/retry`,
  closeTicket: ({ ticketId }: { ticketId: number }) => `${API_ROOT}/tickets/${ticketId}/close`,
  stopTicket: ({ ticketId }: { ticketId: number }) => `${API_ROOT}/tickets/${ticketId}/stop`,
  resolveConflicts: ({ ticketId }: { ticketId: number }) =>
    `${API_ROOT}/tickets/${ticketId}/resolve-conflicts`,
  fixChecks: ({ ticketId }: { ticketId: number }) => `${API_ROOT}/tickets/${ticketId}/fix-checks`,
  runLog: ({ runId }: { runId: number }) => `${API_ROOT}/runs/${runId}/log`,
};
