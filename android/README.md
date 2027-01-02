# Android app

A small native shell (Java; the only library is Google's for Health Connect) that opens the web app from your own server in a full-screen
WebView. Screens, data and updates come from the server, exactly as in the browser, so a new version of
the web app reaches the Android app without a new APK; a new APK it fetches itself (see Updates). Nothing about your server is built in: on first
start the app asks for the address you use in the browser (for example `https://your-server.ts.net:8449`).

What the shell adds over the browser:

- Its own icon and full screen without browser bars; the phone's bars take the colour of the chosen theme
  (the web app calls `window.SportShell.setBarColour`, which only exists inside the app).
- The FIT upload under Activities opens the phone's file picker.
- Workouts from Health Connect (Android 9 or newer; before 14 with the Health Connect app from the Play Store), only after you allow it: Settings › Connections ›
  Health Connect. The app reads them while it is open and sends new ones to your server. With **Share my
  workouts** on it also writes the workouts logged in the app there, with estimated active calories
  (`HealthWriter.java`).
- Copies of the server's backups inside the app (`BackupKeeper.java`), fetched when it is opened. They go when the app is
  removed. Settings › Backup exports one as a file, and so does the page that says the server cannot be reached
  (`setup.html`). How one is put back is in the
  [README](../README.md#backups).
- Two home screen widgets, **Today** (today's training with its picture; small, square and large, the large one
  with a start button) and **Quick start** (start today's session, open the coach). See below.
- The app stays upright when the phone is turned, and the screen stays on while a session runs
  (`SportShell.setStayAwake`, called by `frontend/js/stay-awake.js`).
- A running endurance workout goes on while the phone is locked or another app is in front (`RunService.java`): tones, buzzes
  and the phone's own voice. If the app was open when the phone was locked, the workout itself stands over the lock screen, in
  black and without a way into the rest of the app (`RunCover.java`); otherwise a notification shows the time left, which
  interval it is and the heart rate (`RunNotice.java`). For the voice the phone needs a text-to-speech engine with English.
- A Bluetooth heart rate strap, or a watch that sends its heart rate (`HeartStrap.java`): chosen once in a running workout
  under "⋯" › Heart rate strap, then it connects by itself. The app asks for "nearby devices", on Android 11 and older for the
  location, because Android asks that there for every Bluetooth search; it is never read.
- Links to other sites open in the browser; the back button goes back inside the app.
- When the server cannot be reached (Tailscale off, NAS down) it says so, with Try again and a way to change
  the address.

## Home screen widgets

Hold a finger on the empty home screen › Widgets › Sport, after the app was opened once. The web app hands the
widgets everything they show while it is open (`frontend/js/phone-widgets.js`): the next 14 days, the theme's
colours, the running session and the pictures of each movement in the style chosen in Settings › Look. So they turn to the next day by themselves and
work without a connection. About every half hour, the shortest time Android allows, they also ask the server for
the days (`GET /api/widget`, with the web app's sign-in). Signing out empties them.

Both are drawn as pictures (`WidgetPainter.java`), because Android widgets cannot use the app's fonts; the taps lie
over them (`res/layout/widget_*.xml`). The fonts in `assets/fonts/` are the web app's (`frontend/assets/fonts`, SIL Open
Font License) saved as TrueType: a theme with a new font needs its file there too, else the phone's font is used.

On Android 9 or newer the figure on **Today** moves without end when the training picture is Ink: an animated WebP file
from the APK (`res/drawable-v28`, `res/drawable-nodpi`) lies over the picture of the landscape, and Android plays it only
while the home screen is in view. The Colour style and climbing are still pictures. The figure stands still when the phone saves battery or its animations are switched off (the widget notices within half
an hour). `scripts/build_widget_animations.mjs` builds them from the web app's own drawing code; run it after a movement
in `frontend/js/components/sport-art/` changed or was added. A movement this APK does not know shows its still picture.

## Getting the APK

GitHub builds it (`.github/workflows/android.yml`) whenever `android/` changes on `main`, and makes a release of it
(tag `v1.0.<build number>`, one APK each). The newest one:

https://github.com/fabricefrei/sport-app/releases/latest/download/sport-app.apk

Open that link on the phone, install it (Android asks once to allow installs from the browser), open
**Sport** and type the server address. Tailscale must be on, as for the web app. The build can also be
started by hand: Actions › Android app › Run workflow.

## Updates

The app updates itself (`Updater.java`; the first version that can do it is installed by hand).
When it opens, at most once a day, it asks GitHub for the latest release. A newer APK is loaded into the cache
(about 13 MB) and checked: whole file, this app, the same signing key, a higher version code. Then the web app shows
what is new with **Update now** and **Later** (`frontend/js/components/app-update.js`; Later is quiet for a day, Settings
has a button meanwhile), Android asks once more and installs. The first time Android also wants you to allow installs
from Sport. Data and sign-in stay. Without a connection nothing is said. Settings shows the installed version, and
**Search for an update** there asks GitHub at once.

- What is new comes from `app/src/main/assets/whats-new.txt` in the new APK: the lines the installed app does not have.
  Add a line with every change under `android/`.
- It needs a web app from 2026-12-26 or later on your server, which shows the window.
- An app installed by Obtainium, F-Droid or another store is left to that one; only the button in Settings searches there too.
- GitHub sees the phone's internet address when it is asked, nothing else about you or your server.

## Signing key

Android installs a newer build over the old app only when both are signed with the same key. The key lives in two
repository secrets, `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD` (Settings › Secrets and variables ›
Actions). Without them nothing is released from `main`; builds of pull requests and on your own computer get a throwaway
key. Changing from one key to another needs an uninstall first, once (you then type the address and sign in again).

On Windows, `scripts/make-android-key.ps1` makes the key (nothing to install) and copies each name and value for the
secrets page. In PowerShell:

```powershell
irm https://raw.githubusercontent.com/fabricefrei/sport-app/main/scripts/make-android-key.ps1 | iex
```

Elsewhere, with a JDK:

```sh
keytool -genkeypair -keystore sportapp.jks -alias sportapp -keyalg RSA -keysize 4096 -validity 10000 \
  -storepass '<a long password>' -keypass '<the same password>' -dname 'CN=Sport App'
base64 -w0 sportapp.jks   # the value of ANDROID_KEYSTORE_BASE64
```

Keep the key file and its password safe and out of the repo (`*.jks`, `*.keystore` and `*.p12` are git-ignored):
GitHub never shows a secret again, and a build with another key cannot update the installed app.

## Building locally

JDK 17, the Android SDK (platform 35) and Gradle 8.14: `cd android && gradle assembleRelease`
(`local.properties` with `sdk.dir=...` if `ANDROID_HOME` is not set). The APK is
`app/build/outputs/apk/release/app-release.apk`.
