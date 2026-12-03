import type { PDFDocument } from 'pdf-lib';

export type Fontkit = Parameters<PDFDocument['registerFontkit']>[0];

// Depending on the bundler, fontkit arrives as the module itself or under `default`.
export function fontkitFromModule(mod: Fontkit & { default?: Fontkit }): Fontkit {
  return typeof mod.create === 'function' ? mod : mod.default!;
}

export async function loadFontkit(): Promise<Fontkit> {
  return fontkitFromModule(await import('@pdf-lib/fontkit'));
}
