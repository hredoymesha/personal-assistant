// Lets a dialog wait for the logo screen to finish, so it never opens over the logo.
let gone = false;
const waiting: (() => void)[] = [];

export function markSplashGone(): void {
  gone = true;
  waiting.splice(0).forEach((resolve) => resolve());
}

export function whenSplashGone(): Promise<void> {
  return gone ? Promise.resolve() : new Promise((resolve) => { waiting.push(resolve); });
}
