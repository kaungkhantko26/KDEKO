#!/usr/bin/env bash
# Builds build/KDEKO.app and build/KDEKO-<version>-<arch>.dmg.
#
# Environment (all optional):
#   NODE_BINARY        Standalone node executable to bundle (official nodejs.org build).
#                      Without it the app uses the Node.js installed on the user's Mac.
#   ARCH               arm64 (default: this machine) or x86_64.
#   CODESIGN_IDENTITY  "Developer ID Application: …" to sign for distribution. Default "-" (ad-hoc).
#   NOTARY_PROFILE     notarytool keychain profile; when set, the DMG is notarized and stapled.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./package.json').version")
BUILD_NUMBER=${BUILD_NUMBER:-$(date +%Y%m%d%H%M)}
ARCH=${ARCH:-$(uname -m)}
IDENTITY=${CODESIGN_IDENTITY:--}
OUT=build
APP=$OUT/KDEKO.app
RES=$APP/Contents/Resources
DMG=$OUT/KDEKO-$VERSION-$ARCH.dmg

step() { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }

step "Cleaning"
rm -rf "$APP" "$OUT"/*.dmg "$OUT/app" "$OUT/dmg" "$OUT/AppIcon.iconset"
mkdir -p "$APP/Contents/MacOS" "$RES/app/server" "$RES/bin"

step "Building web app and server bundle"
npm run --silent build
npm run --silent bundle:server
cp -R web/dist "$RES/app/web"
cp "$OUT/app/server/kdeko.mjs" "$RES/app/server/kdeko.mjs"

step "Compiling Swift ($ARCH)"
swiftc -O -target "$ARCH-apple-macos13" -o "$APP/Contents/MacOS/KDEKO" macos/KDEKO/*.swift
swiftc -O -target "$ARCH-apple-macos13" -o "$RES/bin/kdeko-mediakey" macos/mediakey.swift
swiftc -O -target "$ARCH-apple-macos13" -o "$RES/bin/kdeko-appicon" macos/appicon.swift
swiftc -O -target "$ARCH-apple-macos13" -o "$RES/bin/kdeko-apps" macos/apps.swift

step "App icon and Info.plist"
swift macos/make-icon.swift "$OUT/AppIcon.iconset"
iconutil -c icns "$OUT/AppIcon.iconset" -o "$RES/AppIcon.icns"
rm -rf "$OUT/AppIcon.iconset"
sed -e "s/__VERSION__/$VERSION/" -e "s/__BUILD__/$BUILD_NUMBER/" macos/Info.plist > "$APP/Contents/Info.plist"
plutil -lint "$APP/Contents/Info.plist" >/dev/null

if [[ -n "${NODE_BINARY:-}" ]]; then
  step "Bundling Node.js from $NODE_BINARY"
  # Homebrew's node links shared libraries from /opt/homebrew and would break on other Macs.
  if otool -L "$NODE_BINARY" | tail -n +2 | grep -qvE '^\s+/(usr/lib|System)/'; then
    echo "error: $NODE_BINARY links non-system libraries; use the standalone build from nodejs.org" >&2
    otool -L "$NODE_BINARY" >&2
    exit 1
  fi
  NODE_ARCH=$(lipo -archs "$NODE_BINARY")
  [[ " $NODE_ARCH " == *" $ARCH "* ]] || { echo "error: node is $NODE_ARCH, app is $ARCH" >&2; exit 1; }
  mkdir -p "$RES/node/bin"
  cp "$NODE_BINARY" "$RES/node/bin/node"
  chmod 755 "$RES/node/bin/node"
  "$RES/node/bin/node" -e "process.exit(process.versions.node.split('.')[0] >= 22 ? 0 : 1)" \
    || { echo "error: bundled Node must be 22.5 or newer" >&2; exit 1; }
else
  echo "NODE_BINARY not set: this build uses the Node.js installed on the Mac (22.5+)."
fi

step "Signing ($([[ $IDENTITY == - ]] && echo ad-hoc || echo "$IDENTITY"))"
SIGN=(codesign --force --timestamp=none --sign "$IDENTITY")
if [[ $IDENTITY != - ]]; then
  # Apple's timestamp service is for Developer ID certificates; a self-signed certificate signs without one.
  TS=--timestamp
  [[ $IDENTITY == "Developer ID"* ]] || TS=--timestamp=none
  SIGN=(codesign --force "$TS" --options runtime --sign "$IDENTITY")
fi
# Inside-out: nested executables first, then the bundle.
if [[ -f "$RES/node/bin/node" ]]; then "${SIGN[@]}" --entitlements macos/entitlements.plist "$RES/node/bin/node"; fi
"${SIGN[@]}" "$RES/bin/kdeko-mediakey" "$RES/bin/kdeko-appicon" "$RES/bin/kdeko-apps"
"${SIGN[@]}" --entitlements macos/entitlements.plist "$APP"
codesign --verify --strict --deep "$APP"

step "Creating DMG"
# A styled installer window: background with an arrow, large icons placed over it, and the app icon on the disk.
# Window 660 × 400 matches macos/make-dmg-background.swift; icon centers at (170, 190) and (490, 190).
STAGE="$OUT/dmg"
RW="$OUT/rw.dmg"
VOL=/Volumes/KDEKO
mkdir -p "$STAGE/.background"
ditto "$APP" "$STAGE/KDEKO.app"
ln -s /Applications "$STAGE/Applications"
swift macos/make-dmg-background.swift "$OUT/dmgbg" "$ARCH"
# One HiDPI TIFF holds the 1x and 2x backgrounds, so it stays sharp on Retina screens.
tiffutil -cathidpicheck "$OUT/dmgbg/background.png" "$OUT/dmgbg/background@2x.png" -out "$STAGE/.background/background.tiff" 2>/dev/null
rm -rf "$OUT/dmgbg"

# Finder addresses the disk by name, so an already mounted KDEKO image would be ambiguous.
# Ejects a mounted image. Finder or Spotlight can hold it briefly, and a "busy" eject sometimes still
# completes, so a mount point that has gone away counts as success; the last attempts force it.
eject() {
  local mnt=$1
  for attempt in 1 2 3 4 5 6; do
    [[ -d $mnt ]] || return 0
    local force=()
    (( attempt >= 4 )) && force=(-force)
    if hdiutil detach "$mnt" ${force[@]+"${force[@]}"} >"$OUT/hdiutil.log" 2>&1; then rm -f "$OUT/hdiutil.log"; return 0; fi
    [[ -d $mnt ]] || { rm -f "$OUT/hdiutil.log"; return 0; }
    echo "eject attempt $attempt failed: $(tail -1 "$OUT/hdiutil.log")"
    sleep $((attempt * 2))
  done
  cat "$OUT/hdiutil.log" >&2
  return 1
}
if [[ -d $VOL ]]; then eject "$VOL" || { echo "error: eject $VOL and try again" >&2; exit 1; }; fi
# hdiutil intermittently fails with "Resource busy" (notably on CI runners), so retry a few times.
retry() {
  for attempt in 1 2 3 4 5; do
    if "$@" >"$OUT/hdiutil.log" 2>&1; then rm -f "$OUT/hdiutil.log"; return 0; fi
    echo "hdiutil attempt $attempt failed: $(tail -1 "$OUT/hdiutil.log")"
    [[ $attempt == 5 ]] && { cat "$OUT/hdiutil.log" >&2; return 1; }
    sleep $((attempt * 3))
  done
}
retry hdiutil create -volname KDEKO -srcfolder "$STAGE" -fs HFS+ -format UDRW -ov "$RW"
retry hdiutil attach "$RW" -readwrite -noverify -noautoopen -mountpoint "$VOL"

# Lays out the window. Finder may ask once for permission to be controlled; without it the DMG still works,
# it just opens as a plain window.
LAID_OUT=1
osascript <<'APPLESCRIPT' || { LAID_OUT=0; echo "warning: Finder couldn't lay out the window; the DMG works but looks plain"; }
tell application "Finder"
  tell disk "KDEKO"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set bounds of container window to {200, 120, 860, 548}
    set viewOptions to the icon view options of container window
    set arrangement of viewOptions to not arranged
    set icon size of viewOptions to 128
    set text size of viewOptions to 13
    set background picture of viewOptions to file ".background:background.tiff"
    set position of item "KDEKO.app" of container window to {170, 190}
    set position of item "Applications" of container window to {490, 190}
    update without registering applications
    delay 1
    close
  end tell
end tell
APPLESCRIPT
# The disk's own icon, added after Finder's pass (which would drop it).
cp "$RES/AppIcon.icns" "$VOL/.VolumeIcon.icns"
xcrun SetFile -a C "$VOL"
sync
# Let Finder finish writing the window layout before ejecting.
sleep 2
eject "$VOL"
# The mount point can vanish while the disk device is still attached, which makes convert fail with
# "Resource temporarily unavailable". Wait until macOS no longer lists the image, forcing it off if needed.
attached_device() { hdiutil info | awk -v img="$1" 'index($0, "image-path") && index($0, img) {f=1; next} f && /^\/dev\/disk[0-9]+[ \t]/ {print $1; exit} /^=+$/ {f=0}'; }
for attempt in 1 2 3 4 5 6; do
  dev=$(attached_device "$RW")
  [[ -z $dev ]] && break
  echo "image still attached as $dev (attempt $attempt); detaching"
  hdiutil detach "$dev" -force >/dev/null 2>&1 || true
  sleep $((attempt * 2))
done
for attempt in 1 2 3 4 5 6; do
  if hdiutil convert "$RW" -format UDZO -imagekey zlib-level=9 -ov -o "$DMG" >"$OUT/hdiutil.log" 2>&1; then rm -f "$OUT/hdiutil.log"; break; fi
  echo "convert attempt $attempt failed: $(tail -1 "$OUT/hdiutil.log")"
  [[ $attempt == 6 ]] && { cat "$OUT/hdiutil.log" >&2; exit 1; }
  sleep $((attempt * 4))
done
rm -rf "$RW" "$STAGE"

step "Checking DMG"
hdiutil verify "$DMG" -quiet
CHECK="$OUT/dmg-check"
mkdir -p "$CHECK"
retry hdiutil attach "$DMG" -nobrowse -readonly -noautoopen -mountpoint "$CHECK"
[[ -L "$CHECK/Applications" ]] || { echo "error: Applications link missing" >&2; exit 1; }
[[ -f "$CHECK/.background/background.tiff" ]] || { echo "error: background missing" >&2; exit 1; }
[[ -f "$CHECK/.VolumeIcon.icns" ]] || { echo "error: volume icon missing" >&2; exit 1; }
if [[ $LAID_OUT == 1 ]]; then [[ -f "$CHECK/.DS_Store" ]] || { echo "error: window layout missing" >&2; exit 1; }; fi
codesign --verify --strict --deep "$CHECK/KDEKO.app"
eject "$CHECK"
rmdir "$CHECK"
if [[ $IDENTITY != - ]]; then codesign --force --sign "$IDENTITY" "$DMG"; fi

if [[ -n "${NOTARY_PROFILE:-}" ]]; then
  step "Notarizing"
  xcrun notarytool submit "$DMG" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG"
fi

shasum -a 256 "$DMG" | tee "$DMG.sha256"
step "Done: $DMG ($(du -h "$DMG" | cut -f1))"
