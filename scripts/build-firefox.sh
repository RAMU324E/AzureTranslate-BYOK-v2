#!/bin/sh
set -eu

output="$PWD/dist-firefox"
if [ -e "$output" ]; then
  rm -rf "$output"
fi

exec pnpm exec vite build --config vite.firefox.config.ts
