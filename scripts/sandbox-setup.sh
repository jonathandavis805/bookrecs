#!/usr/bin/env bash
# Runs inside the Docker sandbox; sbxenv.yaml pipes it in after creation.
set -euo pipefail

git config --global user.name "$GIT_NAME"
git config --global user.email "$GIT_EMAIL"

if ! command -v node >/dev/null; then
  arch=$(uname -m | sed 's/aarch64/arm64/; s/x86_64/x64/')
  base=https://nodejs.org/dist/latest-v24.x
  tarball=$(curl -fsSL "$base/SHASUMS256.txt" | grep -oE "node-v[0-9.]+-linux-$arch\.tar\.gz" | head -1)
  curl -fsSL "$base/$tarball" | sudo tar -xz -C /usr/local --strip-components=1
fi

if ! command -v bun >/dev/null; then
  curl -fsSL https://bun.sh/install | bash
  sudo ln -sf ~/.bun/bin/bun /usr/local/bin/bun
  sudo ln -sf ~/.bun/bin/bun /usr/local/bin/bunx
fi

bun install
(cd web && bun install)
bunx lefthook install
