import { readFileSync } from 'fs';
import { join } from 'path';
import { runInNewContext } from 'vm';
import type { Reminder } from '../src/domain/reminders';
import { MemoryStore } from '../src/storage/store';

type Web = typeof import('../src/services/reminders.web');
interface Shown { tag: string; title: string; body?: string; data?: unknown; actions?: { action: string }[]; close: () => void }

const MIN = 60_000;
const now = new Date(2026, 11, 23, 10, 0);
const reminder = (id: string, time: string, date = '2026-12-23', kind = 'task'): Reminder =>
  ({ key: `${kind}:${id}:${date}`, title: 'Task due today', body: id, dueDate: date, date, time });
const allOpen = (keys: string[]) => new Set(keys);

/** One browser: every tab opened in it shares the saved values, the shown notifications and the lock. */
function browser() {
  const saved = new Map<string, string>();
  const shown = new Map<string, Shown>();
  const log: string[] = [];
  const state = { permission: 'granted', heldBack: false, saved, shown, log };
  const locks = new Set<string>();
  const registration = {
    showNotification: async (title: string, options: Omit<Shown, 'title' | 'close'>) => {
      log.push(`${options.tag} ${title}`);
      if (!state.heldBack) shown.set(options.tag, { ...options, title, close: () => shown.delete(options.tag) });
    },
    getNotifications: async ({ tag }: { tag?: string } = {}) => [...shown.values()].filter((n) => !tag || n.tag === tag),
  };
  /** `behind`: a tab that has not yet seen what the others just wrote, as happens for a moment in Chrome. */
  const openTab = ({ behind = false } = {}) => {
    const listeners: ((event: { data: unknown }) => void)[] = [];
    const storage: ((event: { key: string | null }) => void)[] = [];
    const Notification = { get permission() { return state.permission; }, requestPermission: async () => state.permission };
    const names = {
      window: { isSecureContext: true, Notification, addEventListener: (_: string, fn: (typeof storage)[0]) => storage.push(fn), removeEventListener: (_: string, fn: (typeof storage)[0]) => storage.splice(storage.indexOf(fn), 1) },
      Notification,
      localStorage: { getItem: (k: string) => (behind ? null : saved.get(k) ?? null), setItem: (k: string, v: string) => { saved.set(k, v); } },
      navigator: {
        locks: { request: async (name: string, _: unknown, work: (lock: object | null) => Promise<unknown>) => {
          if (locks.has(name)) return work(null);
          locks.add(name);
          return work({}).finally(() => locks.delete(name));
        } },
        serviceWorker: { register: async () => registration, ready: Promise.resolve(registration), getRegistration: async () => registration, addEventListener: (_: string, fn: (typeof listeners)[0]) => listeners.push(fn) },
      },
    };
    for (const [name, value] of Object.entries(names)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    let web!: Web;
    jest.isolateModules(() => { web = jest.requireActual('../src/services/reminders.web'); });
    return { web, press: (reminderPress: unknown) => listeners.forEach((fn) => fn({ data: { reminder: reminderPress } })), otherTabSaved: (key: string | null) => storage.forEach((fn) => fn({ key })) };
  };
  return { ...state, state, openTab };
}

const names = ['window', 'Notification', 'localStorage', 'navigator'] as const;
const originals = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
beforeEach(() => { jest.useFakeTimers({ now }); });
afterEach(() => {
  jest.useRealTimers();
  names.forEach((name, i) => {
    const original = originals[i];
    if (original) Object.defineProperty(globalThis, name, original);
    else delete (globalThis as Record<string, unknown>)[name];
  });
});
const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const today = (id: string) => `task:${id}:2026-12-23`;

describe('Reminders in the browser', () => {
  it('ring at their time, with Mark done for tasks only', async () => {
    const { openTab, shown } = browser();
    await openTab().web.scheduleReminders([reminder('Rent', '10:05'), reminder('Gas', '10:05', '2026-12-23', 'bill')]);
    await pass(5 * MIN - 1000);
    expect(shown.size).toBe(0);
    await pass(1000);
    expect([...shown.values()].map((n) => [n.body, n.actions?.map((a) => a.action)])).toEqual([['Rent', ['snooze', 'done']], ['Gas', ['snooze']]]);
  });

  it('ring once with two tabs open, also after it was closed by hand', async () => {
    const { openTab, shown, log } = browser();
    const [a, b] = [openTab(), openTab()];
    await a.web.scheduleReminders([reminder('Rent', '10:05')]);
    await pass(10_000);
    await b.web.scheduleReminders([reminder('Rent', '10:05')]);
    await pass(5 * MIN);
    shown.clear();
    await pass(5 * MIN);
    expect(log).toEqual([`${today('Rent')} Task due today`]);
  });

  it('ring once when both tabs look at the same moment', async () => {
    const { openTab, log } = browser();
    await openTab().web.scheduleReminders([reminder('Rent', '10:05')]);
    await openTab({ behind: true }).web.scheduleReminders([reminder('Rent', '10:05')]);
    await pass(6 * MIN);
    expect(log).toHaveLength(1);
  });

  it('ring again when moved to a later time the same day', async () => {
    const { openTab, log } = browser();
    const { web } = openTab();
    await web.scheduleReminders([reminder('Rent', '10:05')]);
    await pass(6 * MIN);
    await web.scheduleReminders([reminder('Rent', '10:20')], [], { findOpen: allOpen });
    await pass(15 * MIN);
    expect(log).toHaveLength(2);
  });

  it('are not lost when the list is rebuilt just after their time, unless the item was finished', async () => {
    const { openTab, log } = browser();
    const { web } = openTab();
    await web.scheduleReminders([reminder('Rent', '10:05'), reminder('Milk', '10:05')]);
    jest.setSystemTime(now.getTime() + 5 * MIN + 500);
    await web.scheduleReminders([], [], { findOpen: () => new Set([today('Rent')]) });
    expect(log).toEqual([`${today('Rent')} Task due today`]);
  });

  it('come after the computer wakes, the last one of each task and marked as missed on a later day', async () => {
    const { openTab, log } = browser();
    await openTab().web.scheduleReminders([reminder('Pill', '10:05'), reminder('Pill', '10:05', '2026-12-24'), reminder('Rent', '10:05')]);
    jest.setSystemTime(new Date(2026, 11, 24, 12, 0));
    await pass(30_000);
    expect(log.sort()).toEqual(['task:Pill:2026-12-24 Task due today', `${today('Rent')} Missed reminder`].sort());
  });

  it('stay quiet without permission and in a browser that has none', async () => {
    const { openTab, log, state } = browser();
    state.permission = 'default';
    const { web } = openTab();
    await expect(web.reminderPermission()).resolves.toBe('ask');
    await web.scheduleReminders([reminder('Rent', '10:05')]);
    await web.clearShownReminders(() => new Set());
    await pass(10 * MIN);
    expect(log).toEqual([]);
    delete (globalThis as { window?: { Notification?: unknown } }).window!.Notification;
    let old!: Web;
    jest.isolateModules(() => { old = jest.requireActual('../src/services/reminders.web'); });
    expect(old.remindersCanNotify).toBe(false);
    await expect(old.reminderPermission()).resolves.toBe('blocked');
    await expect(old.allowReminderNotifications()).resolves.toBe(false);
  });

  it('says when the computer holds notifications back', async () => {
    const { openTab, state } = browser();
    const { web } = openTab();
    await expect(web.tryReminderNotification()).resolves.toBe(true);
    state.shown.clear();
    state.heldBack = true;
    await expect(web.tryReminderNotification()).resolves.toBe(false);
  });

  it('go away once the task is finished or a newer one shows; other notifications stay', async () => {
    const { openTab, shown } = browser();
    const { web } = openTab();
    await web.tryReminderNotification();
    await web.scheduleReminders([reminder('Rent', '10:05'), reminder('Milk', '10:06')], [{ key: today('Milk'), title: 'Task due today', body: 'Milk', at: now.getTime() + 7 * MIN }]);
    await pass(8 * MIN);
    expect(shown.size).toBe(4);
    await web.clearShownReminders((keys) => new Set(keys.filter((k) => k !== today('Rent'))));
    expect([...shown.keys()]).toEqual(['reminders-on', `snooze:${today('Milk')}`]);
  });

  it('snooze for 10 minutes in every tab and still ring once', async () => {
    const { openTab, log } = browser();
    const store = new MemoryStore();
    const tabs = [openTab(), openTab()];
    for (const { web } of tabs) web.onReminderAction((press) => { void web.snoozeReminder(press as never, store); });
    const press = { action: 'snooze', id: today('Rent'), title: 'Task due today', body: 'Rent', at: now.getTime() };
    tabs[0].press(press);
    await pass(300);
    tabs[1].press(press);
    await pass(9 * MIN);
    expect(log).toEqual([]);
    await expect(tabs[0].web.loadSnoozes(store)).resolves.toHaveLength(1);
    await pass(2 * MIN);
    expect(log).toEqual([`snooze:${today('Rent')} Task due today`]);
  });

  it('keeps a press that opened the app until the data is ready, and ignores anything else', () => {
    const tab = browser().openTab();
    const press = { action: 'done', id: `snooze:${today('Rent')}`, title: 't', body: 'b', at: 5 };
    for (const bad of [undefined, null, {}, { ...press, action: 'delete' }, { ...press, id: 'other:1:2026-12-23' }, { ...press, at: '5' }]) tab.press(bad);
    tab.press(press);
    const heard: unknown[] = [];
    const stop = tab.web.onReminderAction((p) => heard.push(p));
    expect(heard).toEqual([{ action: 'done', key: today('Rent'), notificationId: press.id, title: 't', body: 'b', at: 5 }]);
    stop();
    tab.press(press);
    expect(heard).toHaveLength(1);
  });

  it('hears when another tab saves or erases the data, and nothing else', () => {
    const tab = browser().openTab();
    const heard = jest.fn();
    const stop = tab.web.onOtherTabSave(heard);
    tab.otherTabSaved('aio.reminders.rung');
    expect(heard).not.toHaveBeenCalled();
    tab.otherTabSaved('aio.data');
    tab.otherTabSaved(null);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    tab.otherTabSaved('aio.data');
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('still rings all of them when the browser storage is full', async () => {
    const { openTab, log } = browser();
    const { web } = openTab();
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    await web.scheduleReminders([reminder('Rent', '10:05'), reminder('Milk', '10:05')]);
    await pass(6 * MIN);
    expect(log).toHaveLength(2);
  });

  it('survives a damaged list of what already rang', async () => {
    const { openTab, saved, log } = browser();
    saved.set('aio.reminders.rung', '{broken');
    await openTab().web.scheduleReminders([reminder('Rent', '10:05')]);
    await pass(6 * MIN);
    expect(log).toHaveLength(1);
  });
});

describe('Notification buttons in the service worker', () => {
  const app = 'https://assistant.example/';
  async function click(action: string, urls: string[]) {
    const log: string[] = [];
    const page = (url: string) => ({ url, postMessage: (m: { reminder: { action: string; id: string } }) => log.push(`${url} ${m.reminder.action} ${m.reminder.id}`), focus: async () => log.push(`focus ${url}`) });
    const handlers: Record<string, (event: unknown) => void> = {};
    const self = { addEventListener: (name: string, fn: (event: unknown) => void) => { handlers[name] = fn; }, clients: { matchAll: async () => urls.map(page), openWindow: async (path: string) => { log.push(`open ${path}`); return page('new'); } } };
    runInNewContext(readFileSync(join(__dirname, '../public/sw.js'), 'utf8'), { self, URL, Date });
    let work: Promise<unknown> = Promise.resolve();
    handlers.notificationclick({ action, notification: { tag: 'task:a:2026-12-23', title: 't', body: 'b', close: () => log.push('close') }, waitUntil: (p: Promise<unknown>) => { work = p; } });
    await work;
    return log;
  }

  it('Snooze reaches every app tab and leaves the screen alone', async () => {
    await expect(click('snooze', [`${app}tasks`, `${app}privacy-policy.html`, app])).resolves.toEqual(['close', `${app}tasks snooze task:a:2026-12-23`, `${app} snooze task:a:2026-12-23`]);
  });

  it('Mark done goes to one tab only and brings it to the front', async () => {
    await expect(click('done', [`${app}money`, app])).resolves.toEqual(['close', `${app}money done task:a:2026-12-23`, `focus ${app}money`]);
  });

  it('a tap elsewhere on it only opens the app', async () => {
    await expect(click('', [app])).resolves.toEqual(['close', `focus ${app}`]);
    await expect(click('', [])).resolves.toEqual(['close', 'open /']);
  });

  it('opens the app when it was closed, so the press is not lost', async () => {
    for (const action of ['snooze', 'done']) {
      await expect(click(action, [`${app}privacy-policy.html`])).resolves.toEqual(['close', 'open /', `new ${action} task:a:2026-12-23`]);
    }
  });
});
