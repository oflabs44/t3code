#!/bin/sh
# Recolours the official production icons for the fork: black becomes orange, white stays.
# Needs ImageMagick 7. Run from the repository root: sh assets/ola-code/generate.sh
set -eu
colour="#c2410c"
out="assets/ola-code"
recolour() {
  magick "assets/prod/$1" -channel RGB +level-colors "$colour,#ffffff" +channel "$out/$2"
}
recolour black-universal-1024.png universal-1024.png
recolour t3-black-web-favicon-16x16.png web-favicon-16x16.png
recolour t3-black-web-favicon-32x32.png web-favicon-32x32.png
recolour t3-black-web-apple-touch-180.png web-apple-touch-180.png
recolour t3-black-web-icon-192x192.png web-icon-192x192.png
recolour t3-black-web-icon-512x512.png web-icon-512x512.png
recolour t3-black-web-favicon.ico web-favicon.ico
