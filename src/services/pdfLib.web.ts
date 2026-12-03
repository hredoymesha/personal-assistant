// The web bundler resolves pdf-lib's tslib import to an ES wrapper whose default export is
// undefined, and the PDF export crashes. pdf-lib's own ES build has tslib inlined.
export function loadPdfLib(): Promise<typeof import('pdf-lib')> {
  return import('pdf-lib/dist/pdf-lib.esm.js');
}
