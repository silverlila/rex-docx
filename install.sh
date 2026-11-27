#!/bin/sh
set -eu

repo=$(cd "$(dirname "$0")" && pwd -P)
binary="$repo/dist/rex-docx"
bin="$HOME/.local/bin/rex-docx"

(cd "$repo" && bun run --silent build >/dev/null)
echo "built $binary"

if [ "$(readlink "$bin" 2>/dev/null)" != "$binary" ]; then
  if [ -e "$bin" ] && [ ! -L "$bin" ]; then
    echo "install.sh: $bin exists and is not a symlink; move it away first" >&2
    exit 1
  fi
  mkdir -p "$(dirname "$bin")"
  ln -sfn "$binary" "$bin"
  echo "linked $bin -> $binary"
fi

"$binary" rex install
