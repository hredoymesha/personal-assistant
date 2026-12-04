// Google sends the Drive sign-in back to com.assistant.personal:/oauthredirect. The sign-in screen
// picks that link up itself, so the router must not try to open it as a page.
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    if (!path.includes('oauthredirect')) return path;
    // The app was already open on Settings; staying there lets the sign-in finish.
    return initial ? '/settings' : null;
  } catch {
    return '/';
  }
}
