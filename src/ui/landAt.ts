const TRIES = 20;
const WAIT_MS = 100;

/**
 * Android scrolls before it lays out rows added in the same update, so the first scroll can stop
 * at the end of the old, shorter page. Scrolls again until the place is reached.
 * Returns a function that gives up, for when the user starts to scroll.
 */
export function landAt(measureDistance: (found: (distance: number) => void) => void, scroll: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let left = TRIES;
  const next = () => measureDistance((distance) => {
    if (Math.abs(distance) < 2 || left === 0) return;
    left--;
    scroll();
    timer = setTimeout(next, WAIT_MS);
  });
  next();
  return () => clearTimeout(timer);
}
