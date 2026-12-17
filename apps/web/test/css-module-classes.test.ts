import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Tests do not process CSS, so a class a component names but its stylesheet lacks would render
// as undefined in the browser and nothing else would notice.
const SOURCE_ROOT = resolve(import.meta.dirname, '../src');
const STYLES_IMPORT = /import (\w+) from '(\.[^']+\.module\.css)'/g;
const CLASS_SELECTOR = /\.([A-Za-z_][\w-]*)/g;

const classesDefinedIn = ({ stylesheet }: { stylesheet: string }): Set<string> =>
  new Set([...stylesheet.matchAll(CLASS_SELECTOR)].map(([, name]) => name!));

const classesUsedBy = ({ source, binding }: { source: string; binding: string }): string[] =>
  [...source.matchAll(new RegExp(`\\b${binding}\\.(\\w+)`, 'g'))].map(([, name]) => name!);

const componentFiles = readdirSync(SOURCE_ROOT, { recursive: true, encoding: 'utf8' }).filter(
  (path) => path.endsWith('.tsx'),
);

const usages = componentFiles.flatMap((path) => {
  const file = join(SOURCE_ROOT, path);
  const source = readFileSync(file, 'utf8');

  return [...source.matchAll(STYLES_IMPORT)].map(([, binding, importPath]) => ({
    path,
    source,
    binding: binding!,
    stylesheetPath: resolve(dirname(file), importPath!),
  }));
});

describe('CSS modules', () => {
  it('finds the components that use them', () => {
    expect(usages.length).toBeGreaterThan(0);
  });

  it.each(usages)('$path uses only classes its stylesheet defines', (usage) => {
    const defined = classesDefinedIn({ stylesheet: readFileSync(usage.stylesheetPath, 'utf8') });
    const undefinedClasses = classesUsedBy({ source: usage.source, binding: usage.binding }).filter(
      (name) => !defined.has(name),
    );

    expect(undefinedClasses).toEqual([]);
  });
});
