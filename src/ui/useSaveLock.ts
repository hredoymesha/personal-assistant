import { useState } from 'react';
import type { GestureResponderEvent } from 'react-native';

/** How long the second tap of a double tap can come after the save it belongs to. */
export const DOUBLE_TAP_MS = 500;

/** True for a press that comes too soon after `since` to be meant for what appeared then. */
export const isDoubleTap = (since: number) => Date.now() - since < DOUBLE_TAP_MS;

/** Two taps closer together than this are on the same spot. */
const SAME_SPOT = 48;
export type Spot = { x: number; y: number };
let lastTap: Spot | null = null;

/** A key press comes without a touch event, or in a browser as a click at 0, 0: it has no spot. */
export const spotOf = (e: GestureResponderEvent): Spot => {
  const { pageX: x, pageY: y } = e.nativeEvent ?? {};
  return x || y ? { x, y } : { x: NaN, y: NaN };
};

/** True for the second tap of a double tap, when the first one has already done its work on that spot. */
export const isRepeat = ({ x, y }: Spot) => !!lastTap && Math.abs(x - lastTap.x) < SAME_SPOT && Math.abs(y - lastTap.y) < SAME_SPOT;

export const holdSpot = (tap: Spot) => {
  lastTap = tap;
  // With much data the next row comes up late, so the time starts once that is done.
  setTimeout(() => setTimeout(() => { if (lastTap === tap) lastTap = null; }, DOUBLE_TAP_MS), 0);
};

/**
 * For a button that acts on the first tap and then gives its place to another one, like Delete in a list.
 * The second tap of a double tap would act on that one too.
 */
export const ignoreRepeat = (press: () => void) => (e: GestureResponderEvent) => {
  const tap = spotOf(e);
  if (isRepeat(tap)) return;
  holdSpot(tap);
  press();
};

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
