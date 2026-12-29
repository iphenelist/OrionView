#!/usr/bin/env bash
# Makes the folder that OrionView.iss packs: the app as users get it, its packages, and Node.js.
#
#   installer/stage.sh <folder>
#
# Works on Linux and in Git Bash on Windows. Needs git, npm and curl, and unzip on Linux.
set -Eeuo pipefail
trap 'echo "::error::stage.sh stopped at line $LINENO: $BASH_COMMAND"' ERR # shown on GitHub's page of the check

cd "$(dirname "$0")/.."
stage=$1
mkdir "$stage" # stops here if the folder is already there
stage=$(cd "$stage" && pwd)

git -c core.autocrlf=false archive HEAD | tar -xf - -C "$stage"
# The same way the app installs them. better-sqlite3 brings its Windows file ready-made
(cd "$stage" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
test -f "$stage/node_modules/better-sqlite3/prebuilds/win32-x64.node"

# The version and its checksum are the ones in setup_windows.bat, so there is one place to change them
version=$(sed -n "s/^\$NodeVersion = '\([0-9.]*\)'.*/\1/p" setup_windows.bat)
hash=$(sed -n "s/^ *'win-x64' *= '\([0-9a-f]*\)'.*/\1/p" setup_windows.bat)
name=node-v$version-win-x64
download=$(mktemp -d)
trap 'rm -rf "$download"' EXIT
curl -fsSL --retry 3 -o "$download/node.zip" "https://nodejs.org/dist/v$version/$name.zip"
echo "$hash  $download/node.zip" | sha256sum -c -
if command -v unzip > /dev/null; then
  unzip -q "$download/node.zip" -d "$download"
else
  # Git Bash may have no unzip, but the tar of Windows itself opens zip files
  "$(cygpath "$SYSTEMROOT")/System32/tar.exe" -xf "$(cygpath -w "$download/node.zip")" -C "$(cygpath -w "$download")"
fi
mv "$download/$name" "$stage/runtime"
