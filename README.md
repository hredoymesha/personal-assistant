# Personal Assistant

An app for the day-to-day admin of a household or a shared mess: tasks, expenses, savings goals, debts, wallets, monthly bills and meal splits. It runs on Android and in the browser.

Your records stay on the device. No account, no server, no ads, no analytics. You can type or speak entries in English, বাংলা or Banglish ("120 taka transport kal") and check them before they're saved.

This is a testing preview of version 1.0.0. It isn't on Google Play yet.

- Try it in the browser: https://assistant.hredoymesha.com
- Android APK: [latest release](https://github.com/hredoymesha/personal-assistant/releases/latest)

## Features

- Home: today's tasks, a month summary, and an Emergency SOS panel that calls your emergency number (999 by default) or sends your location to someone you choose.
- Tasks: due dates, times, priorities, repeating tasks, search and undo. Optional reminders for tasks and bills, on the due day or the day before. In the browser they show while the app is open.
- Money: expenses with receipts, savings goals, debts paid oldest first, wallets with transfers, and mess groups that split meals and shared costs.
- Cycle: monthly bills and income, partial payments, a month overview, month locking, CSV, Excel and PDF export of each month, and a daily expense sheet with custom columns and CSV, Excel and PDF export.
- Settings: theme, currency, reminders, emergency number, sample data, Trash, contacts from the phone or a .vcf file, passphrase-encrypted backups and optional Google Drive backup.

Money is stored in whole poisha or cents, so totals are exact, and amounts in different currencies are never added together.

## Running it

You need Node.js 22 (22.13 or newer).

```bash
npm install
npx expo start --web
```

That opens the browser version. Expo Go can't run the phone app, because it lacks the speech module; install the APK or build one.

Tap Load sample data on Home to look around with made-up records. Settings > Remove sample data takes them out again.

Phone and browser data are separate. To move data between them, make an encrypted backup on one and restore it on the other.

## Building the APK

The APK is built with EAS; see [docs/APK_GUIDE.md](docs/APK_GUIDE.md). Release builds are attached to [GitHub Releases](https://github.com/hredoymesha/personal-assistant/releases) with their SHA-256 checksum.

## Google Drive backup

Optional, and off until set up with your own Google Cloud project; see [docs/GOOGLE_DRIVE_SETUP.md](docs/GOOGLE_DRIVE_SETUP.md). Once set up, you can back up to your own Drive from the browser and the Android app. The Android app can also do it by itself, at most once a day when you open it; in the browser, Home offers the day's backup.

## Privacy

- The app doesn't encrypt its working data. On a phone it sits in the app's private storage; in a browser, in that site's localStorage and IndexedDB.
- Backups are encrypted with AES-256-GCM using a key derived from your passphrase. A lost passphrase can't be recovered.
- Plain JSON and CSV exports are readable by anyone who has the file.
- Contacts and location are only read when you tap the button that needs them.
- Speaking an entry sends your voice to the phone's or browser's speech service, usually Google. The app doesn't keep the sound.

More in [public/privacy-policy.html](public/privacy-policy.html), [docs/ENCRYPTION.md](docs/ENCRYPTION.md) and [SECURITY.md](SECURITY.md).

## Development

```bash
npm run typecheck
npm run lint
npm test
```

GitHub Actions runs these and a web export on every push. Pushes to `main` also publish the web version to GitHub Pages (`.github/workflows/pages.yml`).

## Known limits

- Tested on one Android phone so far, and not on iPhone.
- Reloading the web version while offline doesn't work.
- On a phone, a save takes a few seconds once there are several thousand records of every kind.
- Receipts can use up to 20 MB in all, and a whole backup about 30 MB.
- The interface is in English; the command box also understands Bangla.

## License

MIT. See [LICENSE](LICENSE).
