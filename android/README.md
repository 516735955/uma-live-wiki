# 特雷森游戏大厅

Use JDK 17, Gradle 9.9.0 and Android SDK 37. In this directory run `gradle :app:assembleDebug` for a local build or `gradle :app:assembleRelease` for an unsigned release. Sign the latter with Android Build Tools `apksigner` and the original release key stored outside this repository. Verify with `apksigner verify --verbose --print-certs`. Keep the application ID, certificate and App Links fingerprint aligned, and increase versionCode for native updates.

The release starts at `/src/battle/client/hall.html`. Add games to `src/shared/game-catalog.js` and serve their entries at `/zh-Hans/games/<slug>` using lowercase ASCII letters, digits and hyphens. The listening game retains its original URL. The site and installed hall use the same catalog. The idle hall revalidates on foregrounding and once a minute. Changing the catalog or a game does not require publishing a new APK.

The shell only loads approved first-party game paths. New game pages should load connect.js early, use device.js to handle Back and external links, and return to device.hallPath. Test portrait, landscape, input methods, backgrounding and persistent sessions. Native capability changes require a new signed APK. Stage it under shared/downloads before publishing its versioned download link.

The WebView advertises the bridge protocol as TracenMobile/1 and the installed versionCode as TracenBuild/N. Builds 1 and 2 have no build tag. Builds 1 through 3 use the browser for their first upgrade. Starting with build 4 the hall can check and install a signed update from device settings.

Automatic updates are opt-in. JobScheduler checks on unmetered networks with sufficient battery. Installation waits while the app is active or a game is open. On Android 12 and later the installer may complete a self-update in the background. When confirmation is required, the download stays available in the hall. Manual installs request system confirmation.

For a native release, match the version name and code in android/app/build.gradle.kts and src/shared/tracen-install.js. Set code, version, bytes and sha256 in src/battle/client/android.json from the final signed APK. The updater requests that file and the versioned APK directly from the compiled origin and checks the digest, application ID, version and installed signing certificate. Update the exact APK route and extend previous-version redirects in deploy/nginx/nginx-uma-live-wiki.conf. Verify /downloads/Tracen.apk and all previously advertised URLs against the signed artifact.

Installed clients recheck the deployed game when the solo lobby is idle. They retain the current game during play, recovery, account entry and results.
