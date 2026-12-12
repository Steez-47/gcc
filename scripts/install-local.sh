#!/bin/sh
# Adds the built AppImage to this user's application menu. Run `npm run dist` first.
set -eu
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
built="dist/GCC-$version-linux-x86_64.AppImage"
[ -f "$built" ] || { echo "No build found at $built. Run: npm run dist" >&2; exit 1; }

data="${XDG_DATA_HOME:-$HOME/.local/share}"
hicolor="$data/icons/hicolor"
mkdir -p "$HOME/Applications" "$data/applications" "$hicolor/512x512/apps"
install -m 755 "$built" "$HOME/Applications/GCC.AppImage"
install -m 644 assets/icon.png "$hicolor/512x512/apps/gcc.png"
cat > "$data/applications/gcc.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=GCC
Comment=Shop at Woolworths or New World
Exec="$HOME/Applications/GCC.AppImage"
Icon=gcc
Categories=Utility;
StartupWMClass=gcc
EOF

# Refresh icon and desktop caches so menus and desktop shortcuts show the new icon right away.
touch "$hicolor" 2>/dev/null || true
if [ -f "$hicolor/icon-theme.cache" ] && command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t -q "$hicolor" 2>/dev/null || true
fi
if [ -f "$HOME/Desktop/GCC.desktop" ]; then
  touch "$HOME/Desktop/GCC.desktop" 2>/dev/null || true
fi
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q "$data/applications" 2>/dev/null || true
fi
if command -v kbuildsycoca6 >/dev/null 2>&1; then
  kbuildsycoca6 >/dev/null 2>&1 || true
elif command -v kbuildsycoca5 >/dev/null 2>&1; then
  kbuildsycoca5 >/dev/null 2>&1 || true
fi
if command -v dbus-send >/dev/null 2>&1; then
  for group in 0 3 4; do
    dbus-send --session --type=signal /KIconLoader org.kde.KIconLoader.iconChanged "int32:$group" 2>/dev/null || true
  done
fi

echo "Installed. Look for GCC in the application menu."
echo "To remove: rm ~/Applications/GCC.AppImage $data/applications/gcc.desktop $hicolor/512x512/apps/gcc.png"
