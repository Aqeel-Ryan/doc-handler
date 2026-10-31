#!/usr/bin/env bash
# Turn a text PDF into an image-only "scanned" PDF for testing the vision path.
#
#   scripts/make-scan-fixture.sh <input.pdf> <clean|office|phone> [output.pdf]
#
# Tiers:
#   clean   200 DPI render, no degradation (upper bound for OCR accuracy)
#   office  150 DPI, slight skew, blur, light noise, JPEG q70 (office scanner)
#   phone   120 DPI, more skew, uneven brightness, heavier noise, JPEG q45
#
# Needs poppler (pdftoppm, pdftotext) and ImageMagick (magick).
# Degradation uses a fixed seed, so re-running the script gives identical output.
set -euo pipefail

in=${1:?usage: $0 <input.pdf> <clean|office|phone> [output.pdf]}
tier=${2:?tier must be clean, office or phone}
out=${3:-"${in%.pdf}.scan-$tier.pdf"}

case $tier in
  clean)  dpi=200; fx=() ;;
  office) dpi=150; fx=(-background white -rotate 0.6 -blur 0x0.5
                       -attenuate 0.25 +noise Gaussian -quality 70) ;;
  phone)  dpi=120; fx=(-background white -rotate -1.4 -blur 0x0.9
                       -brightness-contrast -6x-12 -attenuate 0.5 +noise Gaussian
                       -quality 45) ;;
  *) echo "unknown tier: $tier" >&2; exit 2 ;;
esac

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

pdftoppm -r "$dpi" -png "$in" "$tmp/page"

for png in "$tmp"/page-*.png; do
  # -extent crops back to the original size after -rotate grows the canvas
  size=$(magick identify -format '%wx%h' "$png")
  magick "$png" -seed 42 "${fx[@]}" -gravity center -extent "$size" \
    -colorspace Gray "${png%.png}.jpg"
done

# -density keeps the page size equal to the original (pixels / dpi = inches)
magick "$tmp"/page-*.jpg -density "$dpi" -units PixelsPerInch -compress JPEG "$out"

chars=$(pdftotext "$out" - | tr -d '[:space:]' | wc -c)
if (( chars > 0 )); then
  echo "warning: $out still has $chars chars of extractable text" >&2
  exit 1
fi
echo "$out ($tier, ${dpi}dpi, no text layer)"
