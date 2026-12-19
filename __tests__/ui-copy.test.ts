import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('screen text', () => {
  it('has no broken HTML entities, such as quot; without its &', () => {
    const broken = sourceFiles(join(__dirname, '..', 'src')).filter((file) =>
      /(^|[^&])\b(quot|amp|apos|lt|gt);/m.test(readFileSync(file, 'utf8')));
    expect(broken).toEqual([]);
  });

  it('shows one example in the Quick command help', () => {
    const source = readFileSync(join(__dirname, '..', 'src', 'ui', 'CommandEntry.tsx'), 'utf8');
    expect(source).toContain('e.g. &quot;I spent 120 taka on transport&quot;. Nothing is saved until you confirm.');
    expect(source.match(/A local command parser/g)).toBeNull();
  });
});
