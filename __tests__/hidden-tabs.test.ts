import { act, createElement, useEffect, useState } from 'react';
import { AppProvider, RestWhileHidden, useApp } from '../src/state/AppProvider';

const { JSDOM } = jest.requireActual<{ JSDOM: new () => { window: { document: Document } } }>('jsdom');
globalThis.document = new JSDOM().window.document;
const { createRoot } = jest.requireActual<{ createRoot: (el: Element) => { render: (page: React.ReactElement) => void; unmount: () => void } }>('react-dom/client');
jest.mock('@react-native-async-storage/async-storage', () => {
  const kept = new Map<string, string>();
  return {
    getItem: async (key: string) => kept.get(key) ?? null,
    setItem: async (key: string, value: string) => { kept.set(key, value); },
    removeItem: async (key: string) => { kept.delete(key); },
    getAllKeys: async () => [...kept.keys()],
  };
});

type App = ReturnType<typeof useApp>;
let live: App;
let hide: (hidden: boolean) => void;
const drawn: App[] = [];

const Rest = RestWhileHidden as React.FC<{ hidden: boolean }>;

function Live() {
  const app = useApp();
  useEffect(() => { live = app; });
  return null;
}
function Page() {
  const app = useApp();
  drawn.push(app);
  return createElement('p', null, `${app.data.tasks.map((t) => t.title).join(',')}|${app.data.settings.theme}`);
}
const page = createElement(Page);
function Tab() {
  const [hidden, setHidden] = useState(false);
  useEffect(() => { hide = setHidden; }, []);
  return createElement(Rest, { hidden }, page);
}
const task = (title: string) => ({
  title, notes: '', dueDate: null, dueTime: null, priority: 'medium' as const, category: 'Personal', recurrence: 'none' as const, originalText: null,
});

describe('A tab that is not on the screen', () => {
  let root: ReturnType<typeof createRoot>;
  const box = document.createElement('div');

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    root = createRoot(box);
    await act(async () => { root.render(createElement(AppProvider, null, createElement(Live), createElement(Tab))); });
    await act(async () => { await live.deleteEverything(); });
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); });

  it('is left alone while something is saved and catches up when it is opened', async () => {
    await act(async () => { hide(true); });
    drawn.length = 0;
    await act(async () => { await live.addTask(task('one')); });
    await act(async () => { await live.addTask(task('two')); });
    expect(live.data.tasks).toHaveLength(2);
    expect(drawn).toHaveLength(0);

    await act(async () => { hide(false); });
    expect(drawn.every((app) => app.data.tasks.length === 2)).toBe(true);
    expect(box.textContent).toMatch(/one/);
    expect(box.textContent).toMatch(/two/);
  });

  it('follows every change while it is on the screen', async () => {
    await act(async () => { await live.addTask(task('seen')); });
    expect(box.textContent).toMatch(/^seen/);
  });

  it('takes new settings at once', async () => {
    await act(async () => { hide(true); });
    await act(async () => { live.setSettings({ theme: 'dark' }); });
    expect(box.textContent).toMatch(/dark$/);
  });

  it('shows nothing old after everything is erased', async () => {
    await act(async () => { await live.addTask(task('old')); });
    await act(async () => { hide(true); });
    await act(async () => { await live.deleteEverything(); });
    expect(box.textContent).not.toMatch(/old/);
  });

  it('works on the newest data with an action it got before it was hidden', async () => {
    const before = live;
    await act(async () => { hide(true); });
    await act(async () => { await live.addTask(task('first')); });
    await act(async () => { await before.addTask(task('second')); });
    expect(live.data.tasks.map((t) => t.title).sort()).toEqual(['first', 'second']);
  });
});
