import fontkit from '@pdf-lib/fontkit';
import { fontkitFromModule } from '../src/services/fontkit';

describe('fontkit module shape', () => {
  it('accepts fontkit itself', () => {
    expect(fontkitFromModule(fontkit)).toBe(fontkit);
  });

  it('unwraps fontkit from an ES module namespace', () => {
    expect(fontkitFromModule({ default: fontkit } as never)).toBe(fontkit);
  });
});
