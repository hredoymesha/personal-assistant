# Encrypted backups

A backup file is encrypted with AES-256-GCM. The key comes from your passphrase through scrypt (N = 32768, r = 8, p = 1) with a fresh random salt for every file, so two backups made with the same passphrase still use different keys. The automatic and daily Drive backups are the exception: they keep one key and use a new random nonce for every file. The file header (format, KDF settings, schema version) is authenticated too, so editing any of it makes the file fail to open.

The passphrase is the only way in and nobody can recover it. The app doesn't store it, except on a phone with automatic Drive backup on, where it stays in the phone's secure storage until you turn that off. Keep it somewhere other than the backup file itself.

The code is in `src/crypto/backup.ts`. It uses the `@noble/hashes` and `@noble/ciphers` libraries; nothing is home-made. On a phone, the AES-GCM step and the checksum of Google Drive files are done by Android itself through `expo-crypto` (`src/services/phoneCipher.ts`), which is much faster with receipt photos. The file is the same either way, so a backup made on a phone opens in the browser and the other way round.

## What happens on restore

1. The file is read and its header checked. Settings that would take unreasonable time or memory are refused before any work starts.
2. You enter the passphrase.
3. The data is decrypted, upgraded to the current schema if it's older, and validated.
4. You see a summary of what's inside.
5. Nothing changes until you type REPLACE and confirm. Right after, you can still undo.

A wrong passphrase or a damaged file stops at step 3 and leaves your data as it was. The app can't tell which of the two it was, so it says so instead of guessing.

## Plain exports

JSON and CSV exports are plain text. Anyone who gets the file can read it. Use an encrypted backup when that matters.

## What isn't encrypted

- The working data inside the app: on a phone it's in the app's private storage, in a browser it's in localStorage, and anything large is in IndexedDB. The app doesn't add its own encryption there.
- Plain-text exports, as above.

Key derivation takes a few seconds on a phone, longer on older ones.
