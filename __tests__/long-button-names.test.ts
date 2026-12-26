import { createElement, type ReactElement } from 'react';
import { Button, Chips } from '../src/ui/components';

const { renderToStaticMarkup } = jest.requireActual<{ renderToStaticMarkup: (page: ReactElement) => string }>('react-dom/server');
jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-safe-area-context', () => ({}));
jest.mock('../src/state/AppProvider', () => ({
  useApp: () => ({ data: { settings: { theme: 'light' } } }),
}));

const NAME = 'Shared flat, lift and garage expenses for the whole year';
const { StyleSheet } = jest.requireActual('react-native-web');

/** The CSS that applies to the tag right before the name, and to the button around it. */
function stylesOf(page: ReactElement) {
  const html = renderToStaticMarkup(page);
  const sheet: string = StyleSheet.getSheet ? StyleSheet.getSheet().textContent : '';
  const css = (tag: string) => (/class="([^"]*)"/.exec(tag)?.[1] ?? '').split(' ')
    .map((name) => new RegExp(`\\.${name}\\{([^}]*)\\}`).exec(sheet)?.[1] ?? '').join('');
  const tags = html.slice(0, html.lastIndexOf(NAME)).match(/<[a-z][^>]*>/g)!;
  return { name: css(tags.at(-1)!), button: css(tags.at(-2)!) };
}

describe('A long name on a button', () => {
  it.each([
    ['Button', createElement(Button, { label: NAME, onPress: () => {} })],
    ['small Button', createElement(Button, { label: NAME, size: 'compact', onPress: () => {} })],
    ['choice', createElement(Chips<string>, { label: 'Group', options: [NAME], value: '', onChange: () => {} })],
  ])('goes to a second line in the middle, never past the edge: %s', (_kind, page) => {
    const { name, button } = stylesOf(page);
    expect(button).toContain('max-width:100%');
    expect(name).toContain('text-align:center');
    expect(name).toContain('align-self:stretch');
    expect(name).not.toContain('max-width');
  });
});
