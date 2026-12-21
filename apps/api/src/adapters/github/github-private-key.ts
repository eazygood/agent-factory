import { readFileSync } from 'node:fs';

// Fixed on purpose: the OS error can quote the path, and the file holds a secret.
const PRIVATE_KEY_UNREADABLE = 'Could not read the file named by GITHUB_APP_PRIVATE_KEY_PATH';

export const readPrivateKey = ({ path }: { path: string }): string => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    throw new Error(PRIVATE_KEY_UNREADABLE);
  }
};
