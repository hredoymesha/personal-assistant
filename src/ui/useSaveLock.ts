import { useState } from 'react';

/** How long the second tap of a double tap can come after the save it belongs to. */
export const DOUBLE_TAP_MS = 500;

/** True for a press that comes too soon after `since` to be meant for what appeared then. */
export const isDoubleTap = (since: number) => Date.now() - since < DOUBLE_TAP_MS;

/** Runs one save at a time; a tap during a save, or right after it when the form is already empty, is dropped. */
export function createSaveLock(onChange: (saving: boolean) => void) {
  let held = false;
  return async (save: () => Promise<unknown>): Promise<void> => {
    if (held) return;
    held = true;
    onChange(true);
    try {
      await save();
    } finally {
      onChange(false);
      setTimeout(() => { held = false; }, DOUBLE_TAP_MS);
    }
  };
}

/** Switching the button off is not enough: a second tap can come before the screen is drawn again. */
export function useSaveLock() {
  const [saving, setSaving] = useState(false);
  const [run] = useState(() => createSaveLock(setSaving));
  return [saving, run] as const;
}
