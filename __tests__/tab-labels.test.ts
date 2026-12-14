import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Bottom tab labels', () => {
  it('stop growing at 1.3x text size so all five names stay whole', () => {
    const layout = readFileSync(join(process.cwd(), 'src/app/_layout.tsx'), 'utf8');
    expect(layout).toContain('maxFontSizeMultiplier={1.3}');
    expect(layout).toContain(`tabBarLabel: ({ children, color, position }) => <TabLabel color={color} compact={compact} beside={position === 'beside-icon'}>{children}</TabLabel>`);
    expect(layout).not.toContain('tabBarLabelStyle');
  });
});
