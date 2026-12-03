import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('app font', () => {
  it('renders every Text and TextInput through the shared component', () => {
    const offenders = sourceFiles(join(process.cwd(), 'src'))
      .filter((file) => !file.endsWith(join('ui', 'Text.tsx')))
      .filter((file) => {
        const imports = readFileSync(file, 'utf8').match(/import\s*\{[^}]*\}\s*from\s*'react-native'/g) ?? [];
        return imports.some((block) => /\bText(Input)?\b(?!Props|Style)/.test(block.replace(/type\s+\w+/g, '')));
      })
      .map((file) => relative(process.cwd(), file));
    expect(offenders).toEqual([]);
  });
});
