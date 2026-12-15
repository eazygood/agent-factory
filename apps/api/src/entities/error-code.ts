// A code is all a log may carry about a failure: the message can hold a path, a name or a secret.
export const errorCodeOf = ({ error }: { error: unknown }): string => {
  const code = error instanceof Error ? (error as { code?: unknown }).code : undefined;

  if (typeof code === 'string' || typeof code === 'number') {
    return String(code);
  }

  return 'UNKNOWN';
};
