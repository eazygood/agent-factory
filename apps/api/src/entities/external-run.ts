export type AgentStepReport =
  | { type: 'file_inspected' | 'edit_prepared'; message: string }
  | { type: 'check_ran'; message: string; command: string; exitCode: number };
