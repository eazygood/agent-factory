import type { CredentialKind } from './proxy-types.ts';

const DISABLE_FLAG = '1';

export const sessionEnv = ({
  kind,
  standIn,
  baseUrl,
}: {
  kind: CredentialKind;
  standIn: string;
  baseUrl: string;
}): Record<string, string> => {
  const shared = {
    ANTHROPIC_BASE_URL: baseUrl,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: DISABLE_FLAG,
    DISABLE_TELEMETRY: DISABLE_FLAG,
  };

  return kind === 'api_key'
    ? { ...shared, ANTHROPIC_API_KEY: standIn }
    : { ...shared, ANTHROPIC_AUTH_TOKEN: standIn, ANTHROPIC_API_KEY: '' };
};
