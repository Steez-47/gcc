#!/bin/sh
# Adds the built AppImage to this user's application menu. Run `npm run dist` first.
set -eu
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
built="dist/GCC-$version-linux-x86_64.AppImage"
[ -f "$built" ] || { echo "No build found at $built. Run: npm run dist" >&2; exit 1; }

data="${XDG_DATA_HOME:-$HOME/.local/share}"
mkdir -p "$HOME/Applications" "$data/applications" "$data/icons/hicolor/512x512/apps"
install -m 755 "$built" "$HOME/Applications/GCC.AppImage"
install -m 644 assets/icon.png "$data/icons/hicolor/512x512/apps/gcc.png"
cat > "$data/applications/gcc.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=GCC
Comment=Compare Woolworths and New World
Exec="$HOME/Applications/GCC.AppImage"
Icon=gcc
Categories=Utility;
StartupWMClass=gcc
EOF
echo "Installed. Look for GCC in the application menu."
echo "To remove: rm ~/Applications/GCC.AppImage $data/applications/gcc.desktop $data/icons/hicolor/512x512/apps/gcc.png"
