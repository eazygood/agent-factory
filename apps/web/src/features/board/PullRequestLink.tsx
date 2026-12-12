import styles from './PullRequestLink.module.css';
import { boardCopy } from './board-copy.ts';

// Always rendered beside the card's own link, never inside it: an anchor in an anchor is invalid.
export const PullRequestLink = ({ url }: { url: string }) => (
  <a
    href={url}
    target="_blank"
    rel="noopener noreferrer"
    aria-label={boardCopy.pullRequestChip.label}
    className={styles.link}
  >
    {boardCopy.pullRequestChip.text}
  </a>
);
