import { act, createElement, useEffect, type ReactElement } from 'react';
import Settings from '../src/app/settings';
import { emptyData, type AppData } from '../src/domain/types';
import { executeRestoreWithRollback, executeUndoWithCapture, getPreRestoreSnapshot, listSnapshots } from '../src/services/restoreRollback';
import { AppProvider, useApp } from '../src/state/AppProvider';
import { makeBackupPlaintext } from '../src/storage/backup';
import { MemoryStore } from '../src/storage/store';

const { JSDOM } = jest.requireActual<{ JSDOM: new () => { window: { document: Document } } }>('jsdom');
globalThis.document = new JSDOM().window.document;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = jest.requireActual<{ createRoot: (el: Element) => { render: (page: ReactElement) => void; unmount: () => void } }>('react-dom/client');

type FieldProps = { label: string; onChangeText: (text: string) => void };
type ButtonProps = { label: string; onPress: () => unknown; disabled?: boolean };
const mockFields = new Map<string, FieldProps>();
const mockButtons = new Map<string, ButtonProps>();
const mockKept = new Map<string, string>();
const mockKeys = new Map<string, string>();
let mockFull = false;
let mockSlowSave = false;
let mockSaving: Promise<void> = Promise.resolve();
let endSave = () => {};
/** Which key read is the slow one: 1 is the next. */
let mockSlowRead = 0;
let mockReading: Promise<void> = Promise.resolve();
let endRead = () => {};

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: unknown }) => children, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('expo-router', () => ({ useFocusEffect: () => {} }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async (key: string) => mockKept.get(key) ?? null,
  setItem: async (key: string, value: string) => {
    if (key === 'aio.data') {
      if (mockSlowSave) await mockSaving;
      if (mockFull) throw new Error('database or disk is full');
    }
    mockKept.set(key, value);
  },
  removeItem: async (key: string) => { mockKept.delete(key); },
  getAllKeys: async () => [...mockKept.keys()],
}));
jest.mock('expo-secure-store', () => ({}));
jest.mock('../src/services/vault', () => ({
  secureVault: {
    isAvailable: async () => true,
    get: async (key: string) => {
      const kept = mockKeys.get(key) ?? null;
      if (mockSlowRead > 0 && --mockSlowRead === 0) await mockReading;
      return kept;
    },
    set: async (key: string, value: string) => { mockKeys.set(key, value); },
    remove: async (key: string) => { mockKeys.delete(key); },
  },
}));
jest.mock('../src/services/files', () => ({ cleanOrphanedTempFiles: () => {} }));
jest.mock('../src/ui/CurrencyPicker', () => ({ CurrencyPicker: () => null }));
jest.mock('../src/ui/EncryptedBackup', () => ({ CreateEncryptedBackup: () => null, UnlockBackup: () => null, VerifyBackup: () => null }));
jest.mock('../src/ui/GoogleDriveBackupModal', () => ({ GoogleDriveBackupSection: () => null }));
jest.mock('../src/ui/ContactsSync', () => () => null);
jest.mock('../src/ui/EmergencySOS', () => ({ EmergencyNumberSettings: () => null }));
jest.mock('../src/ui/Reminders', () => ({ ReminderSettingsCard: () => null }));
jest.mock('../src/ui/components', () => ({
  ...jest.requireActual('../src/ui/components'),
  Screen: ({ children }: { children: unknown }) => children,
  ExpandableSection: ({ children }: { children: unknown }) => children,
  Field: (props: FieldProps) => { mockFields.set(props.label, props); return null; },
  Button: (props: ButtonProps) => { mockButtons.set(props.label, props); return null; },
}));

const withTask = (title: string): AppData => ({
  ...emptyData(),
  tasks: [{ id: title, title, notes: '', category: 'General', priority: 'medium', dueDate: null, dueTime: null, recurrence: 'none', done: false, createdAt: '2026-12-31', deletedAt: null, originalText: null, sample: false }],
});
const titles = (d: AppData) => d.tasks.map((t) => t.title).join();

let live: ReturnType<typeof useApp>;
let root: ReturnType<typeof createRoot>;
let box: HTMLElement;
function Live() {
  const app = useApp();
  useEffect(() => { live = app; });
  return null;
}
const rest = (ms = 30) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
const open = async () => {
  box = document.createElement('div');
  root = createRoot(box);
  await act(async () => root.render(createElement(AppProvider, null, createElement(Live), createElement(Settings))));
  await rest();
};
const close = () => act(async () => root.unmount());
const press = async (label: string) => {
  if (label === 'Undo restore' || label === 'Redo') expect(card()).toBe(label);
  await act(async () => { await mockButtons.get(label)!.onPress(); });
  await rest();
};
const type = (label: string, text: string) => act(async () => mockFields.get(label)!.onChangeText(text));
const addTask = (title: string) => act(async () => {
  await live.addTask({ title, notes: '', dueDate: null, dueTime: null, priority: 'medium', category: 'General', recurrence: 'none', repeatDay: undefined });
});
const undoMessage = async () => { await act(async () => live.toast!.undo!()); await rest(); };
const restore = async (data: AppData) => {
  await type('Paste a backup or expenses CSV', makeBackupPlaintext(data));
  await press('Review pasted text');
  await press('Replace data…');
  await type('Type REPLACE to confirm', 'REPLACE');
  await press('Replace my data');
};
const card = () => {
  const text = box.textContent ?? '';
  return text.includes('Undo recent restore') ? 'Undo restore' : text.includes('Redo / Return to latest data') ? 'Redo' : null;
};
const stored = () => titles(JSON.parse(mockKept.get('aio.data')!));

beforeEach(async () => {
  mockKept.clear();
  mockKeys.clear();
  mockFields.clear();
  mockFull = mockSlowSave = false;
  mockSlowRead = 0;
  mockSaving = new Promise((done) => { endSave = done; });
  mockReading = new Promise((done) => { endRead = done; });
  await open();
  await act(async () => { await live.replaceAll(withTask('own'), true); });
});
afterEach(async () => {
  endSave();
  endRead();
  await close();
});

describe('The card after a restore', () => {
  it('says what its button brings, ten times in a row and after a restart', async () => {
    await restore(withTask('new'));
    for (let i = 0; i < 5; i++) {
      await press('Undo restore');
      expect([stored(), card()]).toEqual(['own', 'Redo']);
      expect(box.textContent).toContain('Previous data is back.');
      await press('Redo');
      expect([stored(), card()]).toEqual(['new', 'Undo restore']);
      expect(box.textContent).toContain('Latest data is back.');
    }
    await close();
    await open();
    expect(card()).toBe('Undo restore');
  });

  it('offers the older data after a Redo with a task added to it', async () => {
    await restore(withTask('new'));
    await press('Undo restore');
    await press('Redo');
    await addTask('added');
    await press('Undo restore');
    expect(stored()).toBe('own');
    await press('Redo');
    expect(stored().split(',').sort()).toEqual(['added', 'new']);
  });

  it('goes between the last two after a second restore', async () => {
    await restore(withTask('A'));
    await press('Undo restore');
    await press('Redo');
    await restore(withTask('B'));
    for (const [button, brings] of [['Undo restore', 'A'], ['Redo', 'B'], ['Undo restore', 'A'], ['Redo', 'B']]) {
      await press(button);
      expect(stored()).toBe(brings);
    }
  });

  it('says how much a press changes, and not that it is lost', async () => {
    await restore(withTask('new'));
    expect(box.textContent).toContain('Changes 2 tasks.');
    expect(box.textContent).not.toContain('will be lost');
  });

  it('names a step that could not be stored', async () => {
    await restore(withTask('new'));
    await press('Undo restore');
    await press('Redo');
    mockFull = true;
    await press('Undo restore');
    expect(box.textContent).toContain('Not undone.');
    mockFull = false;
    await press('Undo restore');
    mockFull = true;
    await press('Redo');
    expect(box.textContent).toContain('Not redone.');
    expect([stored(), card()]).toEqual(['own', 'Redo']);
  });
});

describe('Undo in the message "Data imported"', () => {
  it('takes the restore back, and the card with it', async () => {
    await restore(withTask('new'));
    await undoMessage();
    expect([stored(), card(), live.toast]).toEqual(['own', null, null]);
    expect(box.textContent).not.toContain('Data restored successfully.');
    expect([...mockKept.keys(), ...mockKeys.keys()].filter((key) => key.startsWith('aio.restore'))).toEqual(['aio.restore.snapshots_meta']);
  });

  it('after Undo restore leaves a way back to the own data', async () => {
    await restore(withTask('new'));
    await press('Undo restore');
    await undoMessage();
    expect([stored(), card()]).toEqual(['new', 'Undo restore']);
    await press('Undo restore');
    expect(stored()).toBe('own');
  });

  it('after Redo leaves a way to the restored data', async () => {
    await restore(withTask('new'));
    await press('Undo restore');
    await press('Redo');
    await undoMessage();
    expect([stored(), card()]).toEqual(['own', 'Redo']);
    await press('Redo');
    expect(stored()).toBe('new');
  });

  it('after a CSV import leaves the restore before it', async () => {
    await restore(withTask('new'));
    await type('Paste a backup or expenses CSV', 'date,amount,currency,category,note\n2026-12-30,120,BDT,Food,rice');
    await press('Review pasted text');
    await press('Add 1 expense');
    expect(live.data.expenses).toHaveLength(1);
    await undoMessage();
    expect(live.data.expenses).toEqual([]);
    await close();
    await open();
    await press('Undo restore');
    expect(stored()).toBe('own');
  });

  it('hides the card until the data is stored', async () => {
    await restore(withTask('new'));
    await press('Undo restore');
    mockSlowSave = true;
    await undoMessage();
    expect(card()).toBeNull();
    endSave();
    await rest();
    expect([stored(), card()]).toEqual(['new', 'Undo restore']);
  });

  it('is not overtaken by the card still being read', async () => {
    await restore(withTask('new'));
    await press('Undo restore');
    mockSlowRead = 3; // the copy to go to, the new copy checked, and then the card
    await act(async () => { void mockButtons.get('Redo')!.onPress(); });
    await rest(100);
    expect([live.toast?.message, mockSlowRead]).toEqual(['Data imported', 0]);
    mockSlowSave = true;
    await undoMessage();
    endRead();
    await rest();
    expect(card()).toBeNull();
    endSave();
    await rest();
    expect([stored(), card()]).toEqual(['own', 'Redo']);
    expect(box.textContent).not.toContain('is back.');
  });

  it('keeps every copy when it cannot be stored', async () => {
    await restore(withTask('new'));
    mockFull = true;
    await undoMessage();
    await rest(300); // a refused save is tried again
    expect([stored(), card()]).toEqual(['new', 'Undo restore']);
    expect((await listSnapshots()).map((s) => titles(s.data))).toEqual(['own']);
  });

  it('touches no copy once something else has changed', async () => {
    await restore(withTask('new'));
    const undo = live.toast!.undo!;
    await addTask('added');
    await act(async () => undo());
    expect(live.toast?.message).toBe('Cannot undo: your data changed since.');
    expect(card()).toBe('Undo restore');
  });
});

describe('Dismiss on the card', () => {
  const reviewCsv = async () => {
    await type('Paste a backup or expenses CSV', 'date,amount,currency,category,note\n2026-12-30,120,BDT,Food,rice');
    await press('Review pasted text');
  };
  const copies = () => [...mockKept.keys(), ...mockKeys.keys()].filter((key) => key.startsWith('aio.restore'));

  it('after Undo restore takes the message with it, which would lose the own data', async () => {
    await restore(withTask('new'));
    await press('Undo restore');
    expect(live.toast?.undo).toBeDefined();
    await press('Dismiss');
    expect([stored(), card(), live.toast, copies()]).toEqual(['own', null, null, []]);
    expect(box.textContent).not.toContain('You can Redo');
  });

  it.each([['a restore', []], ['a Redo', ['Undo restore', 'Redo']]])('after %s leaves the message, which brings the own data back', async (_step, presses) => {
    await restore(withTask('new'));
    for (const label of presses) await press(label);
    await press('Dismiss');
    expect([stored(), card()]).toEqual(['new', null]);
    await undoMessage();
    expect(stored()).toBe('own');
  });

  it('leaves the message of a CSV import, but not of an Undo after it', async () => {
    await restore(withTask('new'));
    await press('Undo restore');
    await reviewCsv();
    await press('Add 1 expense');
    expect(card()).toBe('Redo');
    await press('Dismiss');
    await undoMessage();
    expect([stored(), live.data.expenses]).toEqual(['own', []]);
    await restore(withTask('new'));
    await press('Undo restore');
    await press('Dismiss');
    expect(live.toast).toBeNull();
  });

  it('leaves the message of something done on another page', async () => {
    await restore(withTask('new'));
    await press('Undo restore');
    await act(async () => { await live.deleteTask('own'); });
    const message = live.toast;
    expect(message?.undo).toBeDefined();
    await press('Dismiss');
    expect(live.toast).toBe(message);
  });

  it.each(['Undo restore', 'Redo', 'Replace my data', 'Add 1 expense'])('waits for "%s", which has just kept a copy', async (label) => {
    await restore(withTask('new'));
    if (label !== 'Undo restore') await press('Undo restore');
    if (label === 'Replace my data') {
      await type('Paste a backup or expenses CSV', makeBackupPlaintext(withTask('other')));
      await press('Review pasted text');
      await press('Replace data…');
      await type('Type REPLACE to confirm', 'REPLACE');
    }
    if (label === 'Add 1 expense') await reviewCsv();
    expect(mockButtons.get('Dismiss')!.disabled).toBeFalsy();
    mockSlowSave = true;
    await act(async () => { void mockButtons.get(label)!.onPress(); });
    await rest();
    expect(mockButtons.get('Dismiss')!.disabled).toBe(true);
    endSave();
    await rest();
    expect(mockButtons.get('Dismiss')!.disabled).toBeFalsy();
  });

  it('can be pressed again after a step that could not be stored', async () => {
    await restore(withTask('new'));
    mockFull = true;
    await press('Undo restore');
    expect(box.textContent).toContain('Not undone.');
    expect(mockButtons.get('Dismiss')!.disabled).toBeFalsy();
  });

  it('takes the card away before the copies are gone', async () => {
    await restore(withTask('new'));
    await press('Undo restore');
    act(() => { void mockButtons.get('Dismiss')!.onPress(); });
    expect([card(), live.toast]).toEqual([null, null]);
    await rest();
    expect(copies()).toEqual([]);
  });
});

describe('The copies kept for it', () => {
  it('are marked by what they bring back', async () => {
    const store = new MemoryStore(), vault = jest.requireMock('../src/services/vault').secureVault;
    let now = withTask('own');
    const save = (d: AppData) => { now = d; return null; };
    const marks: unknown[] = [];
    await executeRestoreWithRollback(withTask('new'), now, save, store, vault);
    for (let i = 0; i < 5; i++) {
      const copy = await getPreRestoreSnapshot(store, vault);
      marks.push([copy!.kind, titles(copy!.data)]);
      await executeUndoWithCapture(copy!.id, now, save, store, vault);
    }
    expect(marks).toEqual([['pre-restore', 'own'], ['pre-undo', 'new'], ['pre-restore', 'own'], ['pre-undo', 'new'], ['pre-restore', 'own']]);
  });
});
