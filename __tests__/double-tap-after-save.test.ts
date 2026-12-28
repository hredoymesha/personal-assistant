import { act, createElement, useState, type ReactElement } from 'react';
import { Button } from '../src/ui/components';
import { DOUBLE_TAP_MS, useSaveLock } from '../src/ui/useSaveLock';

const { JSDOM } = jest.requireActual<{ JSDOM: new () => { window: { document: Document } } }>('jsdom');
globalThis.document = new JSDOM().window.document;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = jest.requireActual<{ createRoot: (el: Element) => { render: (page: ReactElement) => void; unmount: () => void } }>('react-dom/client');

type Shown = { accessibilityLabel: string; disabled?: boolean; onPress: (e: object) => void };
const mockShown = new Map<string, Shown>();
jest.mock('react-native', () => ({
  ...jest.requireActual('react-native-web'),
  Pressable: (props: Shown) => { mockShown.set(props.accessibilityLabel, props); return null; },
}));
jest.mock('react-native-safe-area-context', () => ({}));
jest.mock('../src/state/AppProvider', () => ({ useApp: () => ({ data: { settings: { theme: 'light' } } }) }));

const SAVE_MS = 80;
let pressed: string[];

/** A form that closes once it is saved, with the export button of the page coming up in its place. */
function Page({ fails, startsOpen = true }: { fails?: boolean; startsOpen?: boolean }) {
  const [open, setOpen] = useState(startsOpen);
  const [saving, run] = useSaveLock();
  const save = async () => {
    pressed.push('Save');
    await new Promise((done) => setTimeout(done, SAVE_MS));
    if (!fails) setOpen(false);
  };
  return createElement('main', null,
    open ? createElement(Button, { key: 'save', label: 'Save', disabled: saving, onPress: () => void run(save) }) : null,
    createElement(Button, { key: 'new', label: 'New', disabled: open, onPress: () => setOpen(true) }),
    open ? null : createElement(Button, { key: 'export', label: 'Export PDF', onPress: () => pressed.push('Export PDF') }));
}

describe('The second tap of a double tap on Save', () => {
  let root: ReturnType<typeof createRoot>;
  const show = (page: ReactElement) => act(async () => root.render(page));
  const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
  const tap = (label: string, place: object = { pageX: 90, pageY: 590 }) => act(async () => {
    const { disabled, onPress } = mockShown.get(label)!;
    if (!disabled) onPress({ nativeEvent: place });
  });

  beforeEach(() => {
    jest.useFakeTimers();
    pressed = [];
    mockShown.clear();
    root = createRoot(document.createElement('div'));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    jest.runAllTimers();
    jest.useRealTimers();
  });

  it('does not press the button that comes up there', async () => {
    await show(createElement(Page));
    await tap('Save');
    await wait(130);
    await tap('Export PDF', { pageX: 96, pageY: 581 });
    expect(pressed).toEqual(['Save']);
  });

  it('does not either when the button that opened the form comes back', async () => {
    await show(createElement(Page, { startsOpen: false }));
    await tap('New', { pageX: 90, pageY: 200 });
    await tap('Save');
    await wait(130);
    await tap('Export PDF');
    expect(pressed).toEqual(['Save']);
    await tap('New', { pageX: 90, pageY: 200 });
    expect(mockShown.get('New')!.disabled).toBe(true);
  });

  it('takes a tap there half a second later', async () => {
    await show(createElement(Page));
    await tap('Save');
    await wait(SAVE_MS);
    await wait(DOUBLE_TAP_MS + 10);
    await tap('Export PDF');
    expect(pressed).toEqual(['Save', 'Export PDF']);
  });

  it('takes a tap somewhere else at once', async () => {
    await show(createElement(Page));
    await tap('Save');
    await wait(130);
    await tap('Export PDF', { pageX: 90, pageY: 660 });
    expect(pressed).toEqual(['Save', 'Export PDF']);
  });

  it.each([['in a browser', { pageX: 0, pageY: 0 }], ['on a phone', {}]])('takes the keyboard at once, %s', async (_where, key) => {
    await show(createElement(Page));
    await tap('Save', key);
    await wait(130);
    await tap('Export PDF', key);
    expect(pressed).toEqual(['Save', 'Export PDF']);
  });

  it('lets a save that failed be tried again', async () => {
    await show(createElement(Page, { fails: true }));
    await tap('Save');
    await wait(SAVE_MS);
    await wait(DOUBLE_TAP_MS + 10);
    await tap('Save');
    expect(pressed).toEqual(['Save', 'Save']);
  });

  it('takes the same button again as soon as its work is done', async () => {
    const Export = () => {
      const [busy, setBusy] = useState(false);
      const run = async () => {
        pressed.push('Export PDF');
        setBusy(true);
        await new Promise((done) => setTimeout(done, SAVE_MS));
        setBusy(false);
      };
      return createElement(Button, { label: 'Export PDF', disabled: busy, onPress: () => void run() });
    };
    await show(createElement(Export));
    await tap('Export PDF');
    await wait(SAVE_MS);
    await tap('Export PDF');
    expect(pressed).toEqual(['Export PDF', 'Export PDF']);
  });

  it('leaves quick taps on an ordinary button alone', async () => {
    await show(createElement(Button, { label: 'Add one', onPress: () => pressed.push('Add one') }));
    for (let i = 0; i < 10; i++) await tap('Add one');
    expect(pressed).toHaveLength(10);
  });
});
