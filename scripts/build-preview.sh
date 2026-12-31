#!/bin/sh
# Build a static preview: the same pages, reading bundled snapshots (run npm run data first)
set -e; cd "$(dirname "$0")/.."; out="${1:?usage: build-preview.sh new-directory}"; mkdir "$out"; cp -R public/. "$out/"; printf 'export const DEMO = true;\n' > "$out/config.js"
