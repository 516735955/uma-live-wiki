# 特雷森游戏大厅

Use JDK 17, Gradle 9.9.0 and Android SDK 37. In this directory run `gradle :app:assembleDebug` for a local build or `gradle :app:assembleRelease` for an unsigned release. Sign the latter with Android Build Tools `apksigner` and the original release key stored outside this repository. Verify with `apksigner verify --verbose --print-certs`. Keep the application ID, certificate and App Links fingerprint aligned, and increase versionCode for native updates.

The release starts at `/src/battle/client/hall.html`. Add games to `src/shared/game-catalog.js` and serve their entries at `/zh-Hans/games/<slug>` using lowercase ASCII letters, digits and hyphens. The listening game retains its original URL. The site and installed hall use the same catalog. The idle hall revalidates on foregrounding and once a minute. Changing the catalog or a game does not require publishing a new APK.

The shell only loads approved first-party game paths. New game pages should load connect.js early, use device.js to handle Back and external links, and return to device.hallPath. Test portrait, landscape, input methods, backgrounding and persistent sessions. Native capability changes require a new signed APK. Stage it under shared/downloads before publishing its versioned download link.

The WebView advertises the bridge protocol as TracenMobile/1 and the installed versionCode as TracenBuild/N. Builds 1 and 2 have no build tag. The hall offers an upgrade for older shells. Android handles installation with user confirmation. For a native release, match the name and code in android/app/build.gradle.kts and src/shared/tracen-install.js, update the exact APK route and extend the previous-version redirects in deploy/nginx/nginx-uma-live-wiki.conf. Verify /downloads/Tracen.apk and all previously advertised URLs against the signed artifact.

Installed clients recheck the deployed game when the solo lobby is idle. They retain the current game during play, recovery, account entry and results.
