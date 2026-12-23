# Google Drive backup setup

Google Drive backup is optional. Everything else in the app, including encrypted backup files you save yourself, works without it.

If you run this repository as it is, the Drive panel in Settings says it isn't set up and the app makes no Google calls. To turn it on you need your own Google Cloud project and an OAuth client for each platform you build.

## Why the client ID isn't in the source

A Google OAuth client ID is not a secret. It ships inside every web page and app that uses it. It's still left out of this repository, for two reasons:

- A client ID only works from the web origins and Android signatures registered in the Google project that owns it. Mine would fail on your localhost or your own domain.
- Sign-ins through someone else's client count against their project, and while the consent screen is in testing mode only their listed test users can sign in.

So each build reads its IDs from environment variables instead. Never put a client secret, service-account JSON or private key in this repository. The app doesn't need any of them.

## 1. Create the Google project

1. Open Google Cloud Console and create a project.
2. Enable the Google Drive API.
3. Set up the OAuth consent screen (Google Auth Platform). Add the app name and a support email. On the Branding page add your home page and privacy policy URLs, and the domain they are on under Authorized domains (for example `example.com`). A logo is not needed, and Google asks for more checks if you add one.
4. Under Data access, add only `https://www.googleapis.com/auth/drive.file`. With this scope the app sees the files it created and nothing else in the user's Drive.
5. Add your own Google account as a test user and try it out.
6. Then open the Audience page and choose Publish app. While the app is in Testing, Google ends every sign-in after 7 days, so automatic backup would stop each week until you connect again.

## 2. Web client

1. Create an OAuth client of type Web application.
2. Under Authorized JavaScript origins add every origin you will open the app from, exactly, with no path and no trailing slash. For example:
   - `http://localhost:8081` for `npx expo start --web`
   - `https://assistant.example.com` for a hosted preview
3. Copy the client ID.
4. Copy `.env.example` to `.env.local` (git ignores it) and fill in:

```
EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
```

5. Restart Expo with `npx expo start --web -c` so the value is picked up.

For the GitHub Pages workflow, save the same ID as a repository variable named `GOOGLE_WEB_CLIENT_ID` (Settings > Secrets and variables > Actions > Variables).

Test it in this order: sign in, back up once, check the file appears in the list, download it, then verify and restore it into test data.

## 3. Android client

1. Get the SHA-1 fingerprint of the key that signs your APK. With EAS: `npx eas-cli@latest credentials -p android`.
2. Create an OAuth client of type Android with package name `com.assistant.personal` and that SHA-1.
3. Open the new client, and under Advanced settings turn on "Enable custom URI scheme". The app signs in with the redirect `com.assistant.personal:/oauthredirect`, which Google refuses for Android clients while this is off.
4. Set `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID` in `.env.local` for local builds, or as an EAS environment variable for cloud builds:

```
npx eas-cli@latest env:set --name EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID --value <client id> --environment development --environment preview --environment production --visibility plaintext
```

Google can take a few minutes to a few hours to apply client changes. Expo Go can't test Android sign-in; use a preview APK.

## 4. iOS client

Create an iOS client for bundle ID `com.assistant.personal` and set `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`. iOS has not been tested.

## Automatic backup

Off by default. The phone app makes one a day by itself. In a browser Google ends the sign-in after about an hour, so there Home offers the day's backup and you tap Back up.
