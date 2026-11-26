#!/bin/sh
# Installs rex-docx from a GitHub release, as
#   curl -fsSL https://github.com/OWNER/REPO/releases/latest/download/install.sh | sh
# It downloads the archive for this Mac's chip and SHA256SUMS, checks the archive against its
# checksum, runs the new rex-docx once, puts it in ~/.local/bin, and sets up its Rex plugin and
# agent skill. `bun run release` writes the repository into it.
#
#   REX_DOCX_INSTALL_DIR   where to install rex-docx (default ~/.local/bin)
#   REX_DOCX_VERSION       the release to install, such as 0.1.0 (default the latest)
#   REX_DOCX_RELEASES_URL  where releases are downloaded from (default the repository's releases)
#
# Everything runs in main, called on the last line, so a download cut off partway runs nothing.
set -eu

fail() {
  echo "rex-docx install: $*" >&2
  exit 1
}

# This Mac's chip, as release archives name it. An Apple Silicon Mac gets arm64 even when this
# shell runs under Rosetta, where `uname -m` says x86_64.
chip() {
  [ "$(uname -s)" = Darwin ] || fail "rex-docx runs on macOS only"
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then echo arm64; else echo x64; fi
}

# Downloads URL to FILE.
fetch() {
  curl -fsSL "$1" -o "$2" || fail "could not download $1"
}

main() {
  repository=__REPOSITORY__
  releases=${REX_DOCX_RELEASES_URL:-https://github.com/$repository/releases}
  install_dir=${REX_DOCX_INSTALL_DIR:-$HOME/.local/bin}
  if [ -n "${REX_DOCX_VERSION:-}" ]; then
    download="$releases/download/v${REX_DOCX_VERSION#v}"
  else
    download="$releases/latest/download"
  fi
  arch=$(chip)

  work=$(mktemp -d) || fail "could not make a temporary directory"
  trap 'rm -rf "$work"' EXIT

  fetch "$download/SHA256SUMS" "$work/SHA256SUMS"
  archive=$(awk -v suffix="-darwin-$arch.tar.xz" 'substr($2, length($2) - length(suffix) + 1) == suffix { print $2 }' "$work/SHA256SUMS")
  [ -n "$archive" ] || fail "$download/SHA256SUMS lists no archive for $arch Macs"
  fetch "$download/$archive" "$work/$archive"
  (cd "$work" && awk -v name="$archive" '$2 == name' SHA256SUMS | shasum -a 256 -c - >/dev/null 2>&1) ||
    fail "$archive does not match its checksum in SHA256SUMS; nothing was installed"

  mkdir "$work/unpacked"
  tar -xJf "$work/$archive" -C "$work/unpacked" rex-docx || fail "could not unpack rex-docx from $archive"
  version=$("$work/unpacked/rex-docx" --version) || fail "the rex-docx in $archive does not run; nothing was installed"

  target="$install_dir/rex-docx"
  mkdir -p "$install_dir" || fail "could not make $install_dir"
  cp "$work/unpacked/rex-docx" "$target.new" && mv -f "$target.new" "$target" || fail "could not install $target"
  echo "installed rex-docx $version to $target"

  "$target" rex install || fail "\`rex-docx rex install\` failed; run it again once the error above is fixed"
  "$target" agent setup || fail "\`rex-docx agent setup\` failed; run it again once the error above is fixed"

  case ":$PATH:" in
    *":$install_dir:"*) ;;
    *) echo "add $install_dir to your PATH to run rex-docx by name" ;;
  esac
}

main
