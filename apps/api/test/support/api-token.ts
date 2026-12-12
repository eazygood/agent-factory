export const TEST_API_TOKEN = 'test-api-token-0123456789-0123456789';

// A same-length token that is not the right one, for the constant-time comparison's equal-length path.
export const WRONG_API_TOKEN = TEST_API_TOKEN.replace(/.$/, 'X');

// An explicit undefined overrides a token the developer's shell may export.
export const NO_API_TOKEN_ENV: NodeJS.ProcessEnv = { ...process.env, FACTORY_API_TOKEN: undefined };

export const API_TOKEN_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  FACTORY_API_TOKEN: TEST_API_TOKEN,
};

export const bearer = ({ token }: { token: string }) => `Bearer ${token}`;
