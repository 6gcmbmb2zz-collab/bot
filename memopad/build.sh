#!/bin/bash
# Build an unsigned MemoPad.ipa with swiftc (no Xcode project needed).
set -euo pipefail
cd "$(dirname "$0")"

SDK_PATH="$(xcrun --sdk iphoneos --show-sdk-path)"
echo "Using SDK: $SDK_PATH"

swiftc -target arm64-apple-ios17.0 -sdk "$SDK_PATH" -parse-as-library -O \
  -o MemoPad-bin App.swift

rm -rf build
mkdir -p build/Payload/MemoPad.app
cp MemoPad-bin build/Payload/MemoPad.app/MemoPad
cp Info.plist build/Payload/MemoPad.app/Info.plist
printf 'APPL????' > build/Payload/MemoPad.app/PkgInfo

# App icon (best effort; the build continues without it if generation fails)
if swift makeicon.swift build/Payload/MemoPad.app; then
  PLIST="build/Payload/MemoPad.app/Info.plist"
  /usr/libexec/PlistBuddy -c "Add :CFBundleIcons dict" "$PLIST" || true
  /usr/libexec/PlistBuddy -c "Add :CFBundleIcons:CFBundlePrimaryIcon dict" "$PLIST" || true
  /usr/libexec/PlistBuddy -c "Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles array" "$PLIST" || true
  /usr/libexec/PlistBuddy -c "Add :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconFiles:0 string AppIcon60x60" "$PLIST" || true
else
  echo "Icon generation skipped"
fi

cd build
zip -qry ../MemoPad.ipa Payload
cd ..
ls -la MemoPad.ipa
