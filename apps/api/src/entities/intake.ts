export const INTAKE_ACTOR = 'intake';

export type IntakeIssue = {
  repository: { githubId: number; owner: string; name: string };
  issue: { number: number; title: string; body: string | null; labels: string[] };
  agent?: string | undefined;
};

export type IntakeResult = { ticketId: number; created: boolean };
