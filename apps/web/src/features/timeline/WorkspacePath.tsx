import { useState } from 'react';

import { boardCopy } from '../board/board-copy.ts';
import styles from './WorkspacePath.module.css';

type CopyState = 'idle' | 'copied' | 'failed';

const { runLinks } = boardCopy;

const COPY_FEEDBACK: Record<CopyState, string> = {
  idle: '',
  copied: runLinks.copied,
  failed: runLinks.copyFailed,
};

export const WorkspacePath = ({ path }: { path: string }) => {
  const [copyState, setCopyState] = useState<CopyState>('idle');

  // The clipboard refuses outside a secure context or when the user denies it; the path stays
  // on screen so it can still be selected by hand.
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  return (
    <span className={styles.workspace}>
      <span className={styles.label}>{runLinks.workspace}</span>
      <code className={styles.path}>{path}</code>
      <button type="button" onClick={() => void copy()}>
        {runLinks.copyPath}
      </button>
      <span role="status" className={styles.feedback}>
        {COPY_FEEDBACK[copyState]}
      </span>
    </span>
  );
};
