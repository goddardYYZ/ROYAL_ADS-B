#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")" && pwd)"
bin="$HOME/.local/bin"
apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$bin" "$apps"
if [[ "${1:-}" == --dependencies ]]; then
    packages=(python3 python3-pil rtl-sdr)
    if ! command -v readsb >/dev/null && ! command -v dump1090-fa >/dev/null && ! command -v dump1090 >/dev/null; then
        packages+=(dump1090-mutability)
    fi
    sudo apt-get update
    sudo apt-get install "${packages[@]}"
fi
python3 -c 'import sys; assert sys.version_info >= (3,9), "Python 3.9+ required"'
printf '#!/usr/bin/env bash\nexec python3 %q "$@"\n' "$root/royal.py" > "$bin/royal-ads-b-testing"
chmod +x "$bin/royal-ads-b-testing"
cat > "$apps/royal-ads-b-testing.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=ROYAL ADS-B Testing
Comment=Local 1090 MHz aircraft tracker
Exec="$bin/royal-ads-b-testing"
Icon=airplane-mode-symbolic
Terminal=true
Categories=Science;HamRadio;
Actions=Demo;

[Desktop Action Demo]
Name=Simulated Toronto traffic
Exec="$bin/royal-ads-b-testing" --demo
DESKTOP
printf 'Installed ROYAL ADS-B Testing in the applications menu. Try %s/royal-ads-b-testing --demo\n' "$bin"
