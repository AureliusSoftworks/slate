#!/bin/sh
# Builds a signed DMG for one Slate app. Signing and notarization run on a Mac only.
set -eu

CHANNEL="${1:-}"
if [ "$CHANNEL" != "main" ] && [ "$CHANNEL" != "beta" ]; then
  echo "Usage: packaging/package-dmg.sh main|beta" >&2
  exit 1
fi

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Notarization gap: this machine is $(uname -s), not a Mac." >&2
  echo "Missing: Developer ID Application certificate, codesign, hdiutil, and notarytool." >&2
  echo "The DMG was not signed or notarized. Nothing was submitted to Apple." >&2
  exit 2
fi

if ! command -v codesign >/dev/null || ! command -v hdiutil >/dev/null || ! xcrun --find notarytool >/dev/null 2>&1; then
  echo "Notarization gap: codesign, hdiutil, or notarytool is missing." >&2
  echo "The DMG was not signed or notarized." >&2
  exit 2
fi

if [ -z "${SLATE_DEVELOPER_ID:-}" ] || [ -z "${SLATE_NOTARY_KEYCHAIN_PROFILE:-}" ]; then
  echo "Notarization gap: set SLATE_DEVELOPER_ID and SLATE_NOTARY_KEYCHAIN_PROFILE." >&2
  echo "The DMG was not signed or notarized." >&2
  exit 2
fi

ROOT="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
if [ "$CHANNEL" = "beta" ]; then
  APP_NAME="Slate Beta"
  BUNDLE_ID="com.aureliussoftworks.slate.beta"
else
  APP_NAME="Slate"
  BUNDLE_ID="com.aureliussoftworks.slate"
fi

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/.background"
cp "$ROOT/packaging/dmg-background.png" "$STAGE/.background/background.png"
ln -s /Applications "$STAGE/Applications"
APP="$STAGE/$APP_NAME.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$ROOT/packaging/dmg-background.png" "$APP/Contents/Resources/dmg-background.png"
cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>$APP_NAME</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>SLATEChannel</key><string>$CHANNEL</string>
</dict></plist>
EOF

DMG="$ROOT/packaging/dist/$APP_NAME.dmg"
mkdir -p "$ROOT/packaging/dist"
hdiutil create -volname "$APP_NAME" -srcfolder "$STAGE" -ov -format UDZO "$DMG"
codesign --sign "$SLATE_DEVELOPER_ID" --timestamp "$DMG"
xcrun notarytool submit "$DMG" --keychain-profile "$SLATE_NOTARY_KEYCHAIN_PROFILE" --wait
echo "Notarized $DMG"
