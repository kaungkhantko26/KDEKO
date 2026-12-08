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
if [[ $IDENTITY != - ]]; then SIGN=(codesign --force --timestamp --options runtime --sign "$IDENTITY"); fi
# Inside-out: nested executables first, then the bundle.
if [[ -f "$RES/node/bin/node" ]]; then "${SIGN[@]}" --entitlements macos/entitlements.plist "$RES/node/bin/node"; fi
"${SIGN[@]}" "$RES/bin/kdeko-mediakey" "$RES/bin/kdeko-appicon" "$RES/bin/kdeko-apps"
"${SIGN[@]}" --entitlements macos/entitlements.plist "$APP"
codesign --verify --strict --deep "$APP"

step "Creating DMG"
mkdir -p "$OUT/dmg"
cp -R "$APP" "$OUT/dmg/"
ln -s /Applications "$OUT/dmg/Applications"
# hdiutil intermittently fails with "Resource busy" (notably on CI runners), so retry a few times.
for attempt in 1 2 3 4 5; do
  if hdiutil create -volname "KDEKO $VERSION" -srcfolder "$OUT/dmg" -ov -format UDZO "$DMG" >"$OUT/hdiutil.log" 2>&1; then break; fi
  echo "hdiutil attempt $attempt failed: $(tail -1 "$OUT/hdiutil.log")"
  [[ $attempt == 5 ]] && { cat "$OUT/hdiutil.log" >&2; exit 1; }
  sleep $((attempt * 3))
done
rm -f "$OUT/hdiutil.log"
rm -rf "$OUT/dmg"
if [[ $IDENTITY != - ]]; then codesign --force --sign "$IDENTITY" "$DMG"; fi

if [[ -n "${NOTARY_PROFILE:-}" ]]; then
  step "Notarizing"
  xcrun notarytool submit "$DMG" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG"
fi

shasum -a 256 "$DMG" | tee "$DMG.sha256"
step "Done: $DMG ($(du -h "$DMG" | cut -f1))"
