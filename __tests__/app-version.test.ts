import { readFileSync } from 'fs';
import { join } from 'path';

const json = (path: string) => JSON.parse(readFileSync(join(process.cwd(), path), 'utf8'));

describe('version of the Android app', () => {
  const { version, android } = json('app.json').expo;

  it('has the preview number in the name and in the code', () => {
    expect(android.versionCode).toBeGreaterThan(30);
    expect(android.version).toBe(`${version}-preview.${android.versionCode}`);
  });

  it('is taken from app.json by the build', () => {
    const { cli, build } = json('eas.json');
    expect(cli.appVersionSource).toBe('local');
    expect(build.preview.autoIncrement).toBeUndefined();
  });
});
