#!/bin/bash
# Lets Isa use the keys in KeyDeck. Run once per Mac: bash tools/keydeck/install.sh
# To take it off again: bash tools/keydeck/install.sh remove
set -euo pipefail
cd "$(dirname "$0")"
HERE="$HOME/Library/Application Support/ISA FrameX"
CHROME="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
ID=emikjljjojilcdhoecjjfoadndeblldh
if [ "${1:-}" = remove ]; then
  rm -f "$CHROME/com.isa.framex.json" "$HERE/helper.js" "$HERE/host.sh"; rmdir "$HERE" 2>/dev/null || true
  echo "Removed. Isa can only use pasted keys now."; exit 0
fi
[ -x /Applications/KeyDeck.app/Contents/Helpers/keydeck ] || { echo "KeyDeck isn't in Applications. Install it first."; exit 1; }
NODE="$(command -v node || true)"
[ -n "$NODE" ] && "$NODE" -e 'process.exit(+process.versions.node.split(".")[0] >= 18 ? 0 : 1)' || { echo "Node 18 or newer is needed (nodejs.org)."; exit 1; }
mkdir -p "$HERE" "$CHROME"
cp helper.js "$HERE/helper.js"
# Chrome starts programs with a bare PATH, so Node's full address is written down.
printf '#!/bin/bash\nexec %q %q\n' "$NODE" "$HERE/helper.js" > "$HERE/host.sh"
chmod 700 "$HERE" "$HERE/host.sh"; chmod 600 "$HERE/helper.js"
printf '{"name":"com.isa.framex","description":"Isa and KeyDeck","path":"%s","type":"stdio","allowed_origins":["chrome-extension://%s/"]}\n' "$HERE/host.sh" "$ID" > "$CHROME/com.isa.framex.json"
echo "Done. Reload ISA FrameX in chrome://extensions, then switch on Use KeyDeck in Isa's settings."
