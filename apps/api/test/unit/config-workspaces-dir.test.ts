import { homedir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config/index.ts';
import { HEADLESS_ENV } from '../support/headless-env.ts';

describe('headless workspacesDir', () => {
  const withDir = ({ dir }: { dir: string | undefined }) =>
    loadConfig({ env: { ...HEADLESS_ENV, FACTORY_WORKSPACES_DIR: dir } }).headless?.workspacesDir;

  it('defaults to ~/.agent-factory/workspaces under the home directory', () => {
    expect(withDir({ dir: undefined })).toBe(path.join(homedir(), '.agent-factory', 'workspaces'));
  });

  it('expands a leading ~/ with the home directory', () => {
    expect(withDir({ dir: '~/x' })).toBe(path.join(homedir(), 'x'));
  });

  it('expands a lone ~', () => {
    expect(withDir({ dir: '~' })).toBe(homedir());
  });

  it('rejects another user home, which it cannot resolve', () => {
    expect(() => withDir({ dir: '~someone/x' })).toThrow(/FACTORY_WORKSPACES_DIR/);
  });

  it('rejects a relative path and names the variable', () => {
    expect(() => withDir({ dir: 'workspaces/x' })).toThrow(/FACTORY_WORKSPACES_DIR/);
  });

  it('normalises .. segments out of an absolute path', () => {
    expect(withDir({ dir: '/var/factory/../factory/workspaces/' })).toBe('/var/factory/workspaces');
  });
});
