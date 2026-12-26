// Fixed text: the timeline never carries anything a client, an agent or GitHub can influence.
export const DASHBOARD_STOP_MESSAGE = 'Stopped from the dashboard';

// The checks of a stop, in the order they are made.
export type StopRefusal = 'no_run' | 'not_stoppable';

export type StopResult =
  { stopped: true; runId: number } | { stopped: false; refusal: StopRefusal };
