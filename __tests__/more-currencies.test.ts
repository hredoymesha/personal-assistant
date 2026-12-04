import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import * as pdfLib from 'pdf-lib';
import { formatMoney, isSupportedCurrency, parseMoney, USER_CURRENCIES } from '../src/domain/money';
import { parseCommand } from '../src/domain/parser/parse';
import { sampleData } from '../src/domain/sample';
import { validateAppData, validateSettings } from '../src/domain/validation';
import { renderReportPdf } from '../src/services/reportFiles';

describe('Added currencies', () => {
  it('can be chosen and are all supported', () => {
    expect(USER_CURRENCIES.slice(0, 4)).toEqual(['BDT', 'USD', 'EUR', 'GBP']);
    for (const code of USER_CURRENCIES) {
      expect(isSupportedCurrency(code)).toBe(true);
      expect(validateSettings({ currency: code, theme: 'system', language: 'en' }).ok).toBe(true);
    }
  });

  it('format and parse with the right number of decimals', () => {
    expect(formatMoney(12345, 'INR')).toBe('₹123.45');
    expect(formatMoney(12345, 'CAD')).toBe('C$123.45');
    expect(formatMoney(12345, 'AED')).toBe('AED 123.45');
    expect(parseMoney('99.50', 'MYR')).toBe(9950);
    expect(parseMoney('500', 'JPY')).toBe(500);
  });

  it('are recognised by code or symbol in a typed command', () => {
    const currencyOf = (text: string) => {
      const result = parseCommand(text, '2026-12-04');
      return result.ok ? result.draft.currency : null;
    };
    expect(currencyOf('lunch 250 inr')).toBe('INR');
    expect(currencyOf('lunch ₹250')).toBe('INR');
    expect(currencyOf('coffee 5 cad')).toBe('CAD');
    expect(currencyOf('taxi 40 aed')).toBe('AED');
  });

  it('do not take over ordinary Banglish words', () => {
    const result = parseCommand('sar kinlam 200 taka', '2026-12-04');
    expect(result.ok && result.draft.currency).toBe('BDT');
  });

  it('print a typed rupee sign in PDF reports', async () => {
    const font = (name: string) => new Uint8Array(readFileSync(join(__dirname, '..', 'assets', 'fonts', name)));
    const drawn: { text: string; font: string }[] = [];
    const spy = jest.spyOn(pdfLib.PDFPage.prototype, 'drawText').mockImplementation(function (this: object, text: string, options?: { font?: pdfLib.PDFFont }) {
      drawn.push({ text, font: options?.font?.name ?? '' });
    });
    await renderReportPdf(pdfLib, fontkit, { regular: font('Caladea-Regular.ttf'), bold: font('Caladea-Bold.ttf'), fallback: font('NotoSerifBengali.ttf') }, 'Report', [{
      title: 'Daily', sheetName: 'Daily',
      columns: [{ label: 'Place', width: 20 }, { label: 'Amount', width: 12 }],
      rows: [{ cells: ['Tea, paid ₹250 in cash', { minor: 25000, currency: 'INR' }] }],
    }], [], {});
    spy.mockRestore();
    const rupee = drawn.find((item) => item.text.includes('₹'));
    expect(rupee?.font).toMatch(/Bengali/);
    expect(drawn.some((item) => item.text.includes('?'))).toBe(false);
  });

  it('leave existing data valid', () => {
    expect(validateAppData(sampleData('2026-12-04')).ok).toBe(true);
  });
});
