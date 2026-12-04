#!/usr/bin/env bash
# Installs an APK on the running emulator, opens it and fails if the app
# crashes or is gone after 25 s. Used by .github/workflows/android-apk.yml so
# a release that cannot start is never published.
set -u
APK="$1"
PKG=com.liquidityradar.app
adb install -r "$APK" || exit 1
adb logcat -c
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null
sleep 25
adb logcat -d > launch-logcat.txt
if grep -q "FATAL EXCEPTION" launch-logcat.txt && grep -A3 "FATAL EXCEPTION" launch-logcat.txt | grep -q "$PKG"; then
  echo "::error::the app crashed on launch"
  grep -A40 "FATAL EXCEPTION" launch-logcat.txt | head -60
  exit 1
fi
if ! adb shell pidof "$PKG" >/dev/null; then
  echo "::error::the app is not running 25 s after launch"
  tail -80 launch-logcat.txt
  exit 1
fi
echo "launch OK: $PKG running, no crash"
