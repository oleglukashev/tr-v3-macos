#!/bin/zsh
set -euo pipefail
cd "${0:A:h}/.."
npm ci --prefix web --no-audit --no-fund
npm run build --prefix web
app_path="${PWD}/dist/TrakenChart.app"
mkdir -p "$app_path/Contents/MacOS" "$app_path/Contents/Resources/Web"
mkdir -p .build/module-cache
swiftc -O -module-cache-path "${PWD}/.build/module-cache" scripts/make-icon.swift \
  -o .build/make-icon -framework AppKit -framework ImageIO
.build/make-icon web/public/images/logo.png .build/AppIcon-1024.png
iconset_path="${PWD}/.build/AppIcon.iconset"
mkdir -p "$iconset_path"
for size in 16 32 128 256 512; do
  sips -s format png -z "$size" "$size" .build/AppIcon-1024.png \
    --out "$iconset_path/icon_${size}x${size}.png" >/dev/null
  double_size=$((size * 2))
  sips -s format png -z "$double_size" "$double_size" .build/AppIcon-1024.png \
    --out "$iconset_path/icon_${size}x${size}@2x.png" >/dev/null
done
python3 scripts/make-icns.py "$iconset_path" "$app_path/Contents/Resources/AppIcon.icns"
swiftc -O -module-cache-path "${PWD}/.build/module-cache" Sources/TrakenChart/main.swift \
  -o "$app_path/Contents/MacOS/TrakenChart" -framework AppKit -framework WebKit
cp Info.plist "$app_path/Contents/Info.plist"
cp -R web/dist/. "$app_path/Contents/Resources/Web/"
codesign --force --deep --sign - "$app_path"
echo "$app_path"
