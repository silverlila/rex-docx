#!/bin/sh
# Installs rex-docx for this user: the command, the Rex plugin, and the line
# that loads the plugin. Running it again changes nothing that is already done.
set -eu

repo=$(cd "$(dirname "$0")" && pwd -P)
bin="$HOME/.local/bin/rex-docx"
plugin="$HOME/.config/rex/docx.lua"
init="$HOME/.config/rex/init.lua"

# link TARGET LINK: make LINK a symlink to TARGET, refusing to replace a file
# that is not already a symlink.
link() {
  if [ "$(readlink "$2" 2>/dev/null)" = "$1" ]; then return; fi
  if [ -e "$2" ] && [ ! -L "$2" ]; then
    echo "install.sh: $2 exists and is not a symlink; move it away first" >&2
    exit 1
  fi
  mkdir -p "$(dirname "$2")"
  ln -sfn "$1" "$2"
  echo "linked $2 -> $1"
}

link "$repo/bin/rex-docx" "$bin"
link "$repo/rex/docx.lua" "$plugin"

if ! grep -qx 'require("docx")' "$init" 2>/dev/null; then
  printf '\n-- Word document panes (Shift+Cmd+D).\nrequire("docx")\n' >> "$init"
  echo "added require(\"docx\") to $init"
fi

rex config reload >/dev/null
echo "reloaded the Rex config"
