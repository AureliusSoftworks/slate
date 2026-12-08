#!/bin/sh
# Builds one signed Slate app into a DMG. The .app is assembled only after the
# production build exits, and the DMG is published only after Apple accepts.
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

if ! command -v codesign >/dev/null || ! command -v hdiutil >/dev/null || ! command -v clang >/dev/null || ! command -v rsync >/dev/null || ! xcrun --find notarytool >/dev/null 2>&1; then
  echo "Notarization gap: codesign, hdiutil, clang, rsync, or notarytool is missing." >&2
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
  EXECUTABLE="SlateBeta"
else
  APP_NAME="Slate"
  BUNDLE_ID="com.aureliussoftworks.slate"
  EXECUTABLE="Slate"
fi

DIST="${SLATE_DIST_DIR:-$ROOT/packaging/dist}"
FINAL="$DIST/$APP_NAME.dmg"
mkdir -p "$DIST"
rm -f "$FINAL"

BUILD_ROOT="${SLATE_BUILD_ROOT:-}"
if [ -n "$BUILD_ROOT" ]; then
  mkdir -p "$BUILD_ROOT/cache/npm" "$BUILD_ROOT/tmp" "$BUILD_ROOT/build"
  export npm_config_cache="$BUILD_ROOT/cache/npm"
  export TMPDIR="$BUILD_ROOT/tmp"
fi
export NEXT_TELEMETRY_DISABLED=1

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/slate-package.XXXXXX")"
MOUNT="$STAGE/mount"
MOUNTED=""
cleanup() {
  if [ -n "$MOUNTED" ]; then
    hdiutil detach "$MOUNT" >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" >/dev/null 2>&1 || true
    MOUNTED=""
  fi
  rm -rf "$STAGE"
}
trap cleanup EXIT
mkdir -p "$MOUNT"

cd "$ROOT"
echo "Installing and building the production app."
if [ "$CHANNEL" = "beta" ]; then
  export SLATE_API_ORIGIN="http://127.0.0.1:3858"
else
  export SLATE_API_ORIGIN="http://127.0.0.1:3848"
fi
npm ci
rm -rf "$ROOT/apps/web/.next"
npm run build
if ! grep -R -q -F "$SLATE_API_ORIGIN" "$ROOT/apps/web/.next"; then
  echo "The web build is pointed at the wrong API." >&2
  exit 1
fi
test -s "$ROOT/apps/api/dist/server.js"
test -d "$ROOT/apps/web/.next"
echo "Build finished. Assembling $APP_NAME.app."

APP="$STAGE/$APP_NAME.app"
APP_ROOT="$APP/Contents/Resources/app"
mkdir -p "$APP/Contents/MacOS" "$APP_ROOT/apps/api" "$APP_ROOT/packages/shared" "$APP_ROOT/packaging/feeds" "$APP_ROOT/node_modules/@slate"

clang -fobjc-arc -Os -mmacosx-version-min=13.0 -arch "$(uname -m)" \
  -framework Cocoa -framework WebKit \
  -o "$APP/Contents/MacOS/$EXECUTABLE" \
  "$ROOT/packaging/macos-launcher.m"

NODE_VERSION="$(node -p process.versions.node)"
case "$(uname -m)" in
  arm64) NODE_ARCH="arm64" ;;
  x86_64) NODE_ARCH="x64" ;;
  *) echo "Unsupported Mac architecture." >&2; exit 1 ;;
esac
NODE_NAME="node-v${NODE_VERSION}-darwin-${NODE_ARCH}"
NODE_CACHE="${BUILD_ROOT:-$STAGE}/cache"
mkdir -p "$NODE_CACHE"
TARBALL="$NODE_CACHE/$NODE_NAME.tar.gz"
SUMS="$NODE_CACHE/SHASUMS256.txt"
if [ ! -s "$TARBALL" ]; then
  curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt" -o "$SUMS"
  curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/$NODE_NAME.tar.gz" -o "$TARBALL"
fi
if [ ! -s "$SUMS" ]; then
  curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt" -o "$SUMS"
fi
EXPECTED="$(awk -v name="$NODE_NAME.tar.gz" '$2 == name { print $1 }' "$SUMS")"
ACTUAL="$(shasum -a 256 "$TARBALL" | awk '{ print $1 }')"
if [ -z "$EXPECTED" ] || [ "$EXPECTED" != "$ACTUAL" ]; then
  rm -f "$TARBALL"
  echo "Node download checksum did not match." >&2
  exit 1
fi
rm -rf "$NODE_CACHE/$NODE_NAME"
tar -xzf "$TARBALL" -C "$NODE_CACHE"
NODE_BIN="$NODE_CACHE/$NODE_NAME/bin/node"
if otool -L "$NODE_BIN" | awk 'NR>1 { print }' | grep -E '/opt/homebrew|/usr/local' >/dev/null; then
  echo "The Node runtime is not relocatable." >&2
  exit 1
fi
"$NODE_BIN" -e "const { DatabaseSync } = require('node:sqlite'); new DatabaseSync(':memory:').close();"
mkdir -p "$APP/Contents/Resources/node"
ditto "$NODE_CACHE/$NODE_NAME/bin" "$APP/Contents/Resources/node/bin"
ditto "$NODE_CACHE/$NODE_NAME/lib" "$APP/Contents/Resources/node/lib"
"$APP/Contents/Resources/node/bin/node" -e "const { DatabaseSync } = require('node:sqlite'); new DatabaseSync(':memory:').close();"

ditto "$ROOT/apps/api/dist" "$APP_ROOT/apps/api/dist"
cp "$ROOT/apps/api/package.json" "$APP_ROOT/apps/api/package.json"
ditto "$ROOT/packages/shared/dist" "$APP_ROOT/packages/shared/dist"
cp "$ROOT/packages/shared/package.json" "$APP_ROOT/packages/shared/package.json"
ln -s "../../packages/shared" "$APP_ROOT/node_modules/@slate/shared"
cp "$ROOT/custom.toml" "$APP_ROOT/custom.toml"
cp "$ROOT/packaging/feeds/$CHANNEL.json" "$APP_ROOT/packaging/feeds/$CHANNEL.json"
printf '%s\n' "$CHANNEL" > "$APP_ROOT/packaging/installed-channel"

STANDALONE="$ROOT/apps/web/.next/standalone"
if [ ! -d "$STANDALONE" ]; then
  echo "The production web build did not include a standalone server." >&2
  exit 1
fi
rsync -aL "$STANDALONE/" "$APP_ROOT/web-standalone/"
SERVER_JS="$(find "$APP_ROOT/web-standalone" -path '*/apps/web/server.js' -type f ! -path '*/node_modules/*' | head -n 1)"
if [ -z "$SERVER_JS" ]; then
  SERVER_JS="$(find "$APP_ROOT/web-standalone" -name server.js -type f ! -path '*/node_modules/*' | head -n 1)"
fi
if [ -z "$SERVER_JS" ] || [ ! -s "$SERVER_JS" ]; then
  echo "The built web server is missing." >&2
  exit 1
fi
SERVER_DIR="$(CDPATH= cd -- "$(dirname "$SERVER_JS")" && pwd)"
mkdir -p "$SERVER_DIR/.next"
rsync -a "$ROOT/apps/web/.next/static/" "$SERVER_DIR/.next/static/"
if [ -d "$ROOT/apps/web/public" ]; then
  rsync -a "$ROOT/apps/web/public/" "$SERVER_DIR/public/"
fi
python3 - "$APP_ROOT" "$SERVER_JS" <<'PY'
import pathlib, sys
app_root = pathlib.Path(sys.argv[1])
server = pathlib.Path(sys.argv[2]).resolve()
standalone = (app_root / "web-standalone").resolve()
script = server.relative_to(standalone).as_posix()
(app_root / "packaging" / "web-entry").write_text("web-standalone\n" + script + "\n")
PY

cp "$ROOT/packaging/dmg-background.png" "$APP/Contents/Resources/dmg-background.png"
cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>$APP_NAME</string>
  <key>CFBundleDisplayName</key><string>$APP_NAME</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleExecutable</key><string>$EXECUTABLE</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>0.1.0</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
  <key>SLATEChannel</key><string>$CHANNEL</string>
</dict></plist>
EOF

python3 - "$APP" "$BUNDLE_ID" "$CHANNEL" "$APP_ROOT" <<'PY'
import pathlib, plistlib, sys
app = pathlib.Path(sys.argv[1])
bundle_id, channel = sys.argv[2], sys.argv[3]
app_root = pathlib.Path(sys.argv[4])
info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
server = app_root / "apps/api/dist/server.js"
if info.get("CFBundleIdentifier") != bundle_id or info.get("SLATEChannel") != channel:
    raise SystemExit("The app bundle does not match the requested channel.")
if channel == "beta" and bundle_id == "com.aureliussoftworks.slate":
    raise SystemExit("Beta was given the main bundle id.")
if not server.is_file() or server.stat().st_size < 1000:
    raise SystemExit("The packaged API is not the built server.")
if (app_root / "packaging/installed-channel").read_text().strip() != channel:
    raise SystemExit("The packaged channel file does not match.")
for link in app.rglob("*"):
    if not link.is_symlink():
        continue
    target = str(link.readlink())
    if target.startswith("/"):
        raise SystemExit("The app contains an absolute symlink.")
print("Packaged app contains the built server.")
PY

ENT="$ROOT/packaging/entitlements.plist"
find "$APP" -type f > "$STAGE/files.txt"
while IFS= read -r file; do
  if file -b "$file" | grep -q Mach-O; then
    codesign --force --options runtime --timestamp --sign "$SLATE_DEVELOPER_ID" --entitlements "$ENT" "$file" || exit 1
  fi
done < "$STAGE/files.txt"
codesign --force --options runtime --timestamp --sign "$SLATE_DEVELOPER_ID" --entitlements "$ENT" "$APP"
codesign --verify --deep --strict "$APP"

submit_and_staple() {
  target="$1"
  receipt="$2"
  staple_target="$3"
  json="$(xcrun notarytool submit "$target" --keychain-profile "$SLATE_NOTARY_KEYCHAIN_PROFILE" --wait --output-format json --no-progress)"
  printf '%s\n' "$json" > "$receipt"
  status="$(printf '%s' "$json" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("status",""))')"
  echo "Apple status: $status"
  if [ "$status" != "Accepted" ]; then
    echo "Apple did not accept the upload. Nothing was stapled." >&2
    id="$(printf '%s' "$json" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("id",""))')"
    if [ -n "$id" ]; then
      xcrun notarytool log "$id" --keychain-profile "$SLATE_NOTARY_KEYCHAIN_PROFILE" > "$receipt.log" || true
    fi
    return 1
  fi
  xcrun stapler staple "$staple_target"
  xcrun stapler validate "$staple_target"
}

echo "Submitting the app to Apple."
ditto -c -k --keepParent "$APP" "$STAGE/app.zip"
if ! submit_and_staple "$STAGE/app.zip" "$DIST/$APP_NAME.app-notarization.json" "$APP"; then
  exit 1
fi

echo "Apple accepted the app. Building the disk image."
ditto "$APP" "$DIST/$APP_NAME.app"
KB="$(du -sk "$APP" | awk '{ print $1 }')"
MB="$(( KB / 1024 + 160 ))"
RAW="$STAGE/layout.dmg"
hdiutil create -size "${MB}m" -fs HFS+ -volname "$APP_NAME" -type UDIF -nospotlight "$RAW" >/dev/null
hdiutil attach "$RAW" -nobrowse -noautoopen -mountpoint "$MOUNT" >/dev/null
MOUNTED=1
ditto "$APP" "$MOUNT/$APP_NAME.app"
ln -s /Applications "$MOUNT/Applications"
mkdir -p "$MOUNT/.background"
cp "$ROOT/packaging/dmg-background.png" "$MOUNT/.background/background.png"
diskutil rename "$MOUNT" "Slate Layout $$" >/dev/null
MOUNT_PHYSICAL="$(CDPATH= cd -- "$MOUNT" && pwd -P)"
osascript "$ROOT/packaging/dmg-layout.applescript" "$MOUNT_PHYSICAL" "$APP_NAME.app"
diskutil rename "$MOUNT" "$APP_NAME" >/dev/null
python3 - "$MOUNT" "$APP_NAME.app" <<'ENDCHECK'
import pathlib, sys
mount = pathlib.Path(sys.argv[1])
app_name = sys.argv[2]
data = (mount / ".DS_Store").read_bytes()
if app_name.encode("utf-16-be") not in data or "Applications".encode("utf-16-be") not in data or b"bwsp" not in data:
    raise SystemExit("The disk image layout was not saved.")
print("Disk image layout saved.")
ENDCHECK
hdiutil detach "$MOUNT" >/dev/null
MOUNTED=""
IMAGE="$STAGE/$APP_NAME.dmg"
hdiutil convert "$RAW" -format UDZO -imagekey zlib-level=9 -o "$IMAGE" >/dev/null
hdiutil verify "$IMAGE" >/dev/null
codesign --sign "$SLATE_DEVELOPER_ID" --timestamp "$IMAGE"
codesign --verify --strict "$IMAGE"

echo "Submitting the disk image to Apple."
if ! submit_and_staple "$IMAGE" "$DIST/$APP_NAME.dmg-notarization.json" "$IMAGE"; then
  exit 1
fi
spctl --assess --type open --context context:primary-signature "$IMAGE" >/dev/null

hdiutil attach "$IMAGE" -readonly -nobrowse -noautoopen -mountpoint "$MOUNT" >/dev/null
MOUNTED=1
test -s "$MOUNT/$APP_NAME.app/Contents/Resources/app/apps/api/dist/server.js"
file "$MOUNT/$APP_NAME.app/Contents/MacOS/$EXECUTABLE" | grep -q Mach-O
hdiutil detach "$MOUNT" >/dev/null
MOUNTED=""

mv "$IMAGE" "$FINAL"
echo "Notarized $FINAL"
echo "Apple accepted and the ticket is stapled."
