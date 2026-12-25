# Weather for the Lenovo ThinkSmart View (LineageOS 15.1, Android 8.1)

## Install

On the display, open this page in the browser and tap **[Download the app](https://github.com/dcrawford87/weather-display/raw/main/release/weather.apk)**. Open the downloaded file, allow installs from the browser if asked, and tap Install. After that, the app keeps itself up to date.

On first start, allow the camera if you want the display to wake when it sees motion, then type your city. If the screen doesn't turn off when no one is there, tap the location name, then **Allow**. To uninstall the app later, first turn it off under device admin apps in the display's security settings.

## What is in here

- `ui/`: everything you see (HTML, CSS, JavaScript). `live` in `app.js` is the only code that talks to the weather service (Open-Meteo, no key).
- `preview/`: sample data and sky buttons, added only to the browser preview.
- `android/`: the shell around the page. `MainActivity` shows the page, turns the screen off when no one is there and switches page versions, `Updater` downloads updates, `ScreenOff` turns the screen off, `WakeService` and `MotionDetector` wake the screen. Camera frames are compared in memory and never stored or sent.
- `android/update-url.txt`: address of `release/latest.json`. Displays check it every 3 hours while the weather is showing.
- `build-apk.sh`: builds everything into `build/`. Its header lists the packages it needs.
- `signing/weather.keystore`: not in Git, and must never be published. Back it up: updates must be signed with the same key.

## Release
1. Change to the page: raise `ui/VERSION`. Displays update by themselves.
2. Change to the Android part: also raise `versionCode` in `AndroidManifest.xml`. Each display then shows "Install app update".
3. Run `./build-apk.sh` and `./release.py`, then commit and push `release/`.

A page that does not start within a minute is dropped, and the display goes back to the last one that worked.
