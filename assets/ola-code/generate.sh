#!/bin/sh
# Renders the fork's icons from icon.svg. Needs rsvg-convert and ImageMagick 7.
# Run from the repository root: sh assets/ola-code/generate.sh
set -eu
dir="assets/ola-code"
render() { rsvg-convert -w "$1" -h "$1" "$dir/icon.svg" -o "$2"; }
render 1024 "$dir/universal-1024.png"
render 16 "$dir/web-favicon-16x16.png"
render 32 "$dir/web-favicon-32x32.png"
render 180 "$dir/web-apple-touch-180.png"
render 192 "$dir/web-icon-192x192.png"
render 512 "$dir/web-icon-512x512.png"
render 256 "$dir/favicon-256.png"
magick "$dir/favicon-256.png" -define icon:auto-resize=256,128,64,48,32,24,16 "$dir/web-favicon.ico"
rm "$dir/favicon-256.png"
