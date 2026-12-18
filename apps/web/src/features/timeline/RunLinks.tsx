import type { RunSummary } from '@agent-factory/contracts';

import { apiPaths } from '../../api/paths.ts';
import { boardCopy } from '../board/board-copy.ts';
import styles from './RunLinks.module.css';
import { WorkspacePath } from './WorkspacePath.tsx';

const { runLinks } = boardCopy;

// A succeeded run's workspace is deleted at once, and its log is not worth offering: both
// exist for working out why a run failed.
export const RunLinks = ({ run }: { run: RunSummary }) => {
  if (run.simulated) {
    return null;
  }

  const failed = run.status === 'failed';
  const showLog = failed && run.hasLog;
  const workspacePath = failed ? run.workspacePath : null;

  if (run.pullRequestUrl === null && !showLog && run.traceUrl === null && workspacePath === null) {
    return null;
  }

  return (
    <div className={styles.links}>
      {run.pullRequestUrl && (
        <a href={run.pullRequestUrl} target="_blank" rel="noopener noreferrer">
          {runLinks.pullRequest}
        </a>
      )}
      {showLog && (
        <a href={apiPaths.runLog({ runId: run.id })} target="_blank" rel="noopener noreferrer">
          {runLinks.viewLog}
        </a>
      )}
      {run.traceUrl && (
        <a href={run.traceUrl} target="_blank" rel="noopener noreferrer">
          {runLinks.openTrace}
        </a>
      )}
      {workspacePath !== null && <WorkspacePath key={run.id} path={workspacePath} />}
    </div>
  );
};
