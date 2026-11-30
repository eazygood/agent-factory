export const waitFor = async ({
  check,
  timeoutMs,
  intervalMs,
}: {
  check: () => Promise<boolean>;
  timeoutMs: number;
  intervalMs: number;
}): Promise<void> => {
  const deadline = Date.now() + timeoutMs;

  while (!(await check())) {
    if (Date.now() >= deadline) {
      throw new Error(`Condition not met within ${timeoutMs}ms`);
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
};
