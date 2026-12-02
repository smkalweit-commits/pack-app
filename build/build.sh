#!/bin/sh
# Baut die Shopify-Version: Quelle (Claude-Version) -> transform -> minify -> index.html
set -e
D=$(cd "$(dirname "$0")" && pwd)
python3 "$D/transform.py" "$1" "$D/out.html" "$D/defaults.json"
node "$D/minify.mjs" "$D/out.html" "$D/../index.html"
