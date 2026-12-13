import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';

const root = join(__dirname, '..');
const read = (file: string) => readFileSync(join(root, file));
const sha = (file: string) => createHash('sha256').update(read(file)).digest('hex');
const expo = JSON.parse(read('app.json').toString('utf8')).expo;

// The images Expo's template ships with; the app must not fall back to them.
const TEMPLATE_IMAGES: Record<string, string> = {
  'assets/icon.png': '119462bb78eb240a',
  'assets/splash-icon.png': '5f4c0a732b6325bf',
};

describe('App icon and splash screen', () => {
  it('uses the app logo, not the Expo template images', () => {
    for (const [file, templateHash] of Object.entries(TEMPLATE_IMAGES)) expect(sha(file).startsWith(templateHash)).toBe(false);
  });

  it('shows the logo on an indigo splash, dark in dark mode', () => {
    const plugin = expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-splash-screen');
    expect(plugin?.[1]).toMatchObject({
      image: './assets/splash-icon.png',
      backgroundColor: '#312E81',
      dark: { backgroundColor: '#0F172A' },
    });
    expect(expo.android.adaptiveIcon.backgroundColor).toBe('#312E81');
  });

  it('covers the splash hand-over with the same logo until data is ready, with a time limit', () => {
    const layout = read('src/app/_layout.tsx').toString('utf8');
    expect(layout).toContain('SplashScreen.preventAutoHideAsync()');
    expect(layout).toContain("require('../../assets/splash-icon.png')");
    expect(layout).toContain('style={{ width: 200, height: 200 }}');
    expect(layout).toContain("backgroundColor: dark ? '#0F172A' : '#312E81'");
    expect(layout).toContain("const ready = late || (fontsReady && status === 'ready' && handedOver);");
    expect(layout).toContain('setTimeout(() => setHandedOver(true), SPLASH_HANDOVER_MS)');
    // Taps during the splash must not reach buttons hidden under it, such as Call 999.
    expect(layout).not.toMatch(/<Animated\.View\s+pointerEvents="none"/);
    expect(layout).toContain('}, SPLASH_LIMIT_MS);');
  });

  it('draws the cover at the size the native splash uses', () => {
    const plugin = expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-splash-screen');
    expect(plugin[1].imageWidth).toBe(200);
  });
});
