import { useRepos } from '../../api/board-queries.ts';
import styles from './RepoFilter.module.css';
import { boardCopy } from './board-copy.ts';

const ALL_REPOSITORIES = '';

type RepoFilterProps = {
  repoId: number | null;
  onSelectRepo: (repoId: number | null) => void;
};

// A failed repositories request leaves only "All repositories"; the board itself still works.
export const RepoFilter = ({ repoId, onSelectRepo }: RepoFilterProps) => {
  const repos = useRepos().data?.repos ?? [];

  return (
    <label className={styles.filter}>
      {boardCopy.repositoryLabel}
      <select
        value={repoId === null ? ALL_REPOSITORIES : String(repoId)}
        onChange={(event) =>
          onSelectRepo(event.target.value === ALL_REPOSITORIES ? null : Number(event.target.value))
        }
      >
        <option value={ALL_REPOSITORIES}>{boardCopy.allRepositories}</option>
        {repos.map((repo) => (
          <option key={repo.id} value={repo.id}>
            {repo.owner}/{repo.name}
          </option>
        ))}
      </select>
    </label>
  );
};
