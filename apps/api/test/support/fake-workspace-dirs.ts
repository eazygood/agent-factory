export const fakeWorkspaceDirs = ({
  runId,
  claimNumber,
}: {
  runId: number;
  claimNumber: number;
}) => {
  const claimDir = `/work/run-${runId}/claim-${claimNumber}`;

  return {
    baseClonePath: `${claimDir}/base`,
    sessionCheckoutPath: `${claimDir}/session`,
    checkCheckoutPath: `${claimDir}/checks`,
    publishPath: `${claimDir}/publish`,
    controlPath: `${claimDir}/control`,
    logPath: `/work/run-${runId}/run.log`,
  };
};
