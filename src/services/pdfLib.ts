export function loadPdfLib(): Promise<typeof import('pdf-lib')> {
  return import('pdf-lib');
}
