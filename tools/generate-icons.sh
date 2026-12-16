#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Regenerate the home-screen PNGs from the generic SVG on macOS.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
for size in 180 192 512; do
  sed "s/width=\"120\" height=\"120\" viewBox=/width=\"$size\" height=\"$size\" viewBox=/" public/art/icon.svg > "$tmp/icon.svg"
  sips -s format png "$tmp/icon.svg" --out "public/art/home-$size.png" >/dev/null
done
cp public/art/home-512.png public/art/home-maskable-512.png
