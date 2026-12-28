#!/usr/bin/env bash
# OrionView - one-click setup and launch for Linux (also used on macOS).
#
# Nothing needs to be installed first, and no administrator password is needed.
# If this computer has no suitable Node.js, a private copy is downloaded into
# the "runtime" folder next to this script. OrionView is also added to the applications menu.
# The app then runs in the background, so the terminal can be closed.
#
# The menu entry runs:  setup_linux.sh icon <path of node>
set -euo pipefail

NODE_VERSION="24.19.0"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUNTIME_DIR="$APP_DIR/runtime"
TMP_DIR="$APP_DIR/runtime.tmp"
MODE="${1:-}"
KNOWN_NODE="${2:-}"

step() { echo "[...] $*"; }
ok()   { echo "[OK]  $*"; }
fail() {
  echo "[X]   $*" >&2
  rm -rf "$TMP_DIR"
  if [ "$MODE" = icon ]; then
    # There is no terminal to read this in
    notify-send -i "$APP_DIR/public/assets/icon.png" "OrionView could not start" "Run setup_linux.sh in a terminal to see why: $APP_DIR" 2>/dev/null || true
  elif [ -t 0 ]; then
    read -rp "Press Enter to close..."
  fi
  exit 1
}

node_ok() {
  "$1" -e 'process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)' >/dev/null 2>&1
}

find_node() {
  if node_ok "$RUNTIME_DIR/bin/node"; then
    echo "$RUNTIME_DIR/bin/node"
  elif command -v node >/dev/null 2>&1 && node_ok "$(command -v node)"; then
    command -v node
  elif [ -n "$KNOWN_NODE" ] && node_ok "$KNOWN_NODE"; then
    echo "$KNOWN_NODE"
  else
    return 1
  fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

install_node() {
  local target hash file
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64)               target=linux-x64;    hash=f625d97cd707df4ff96254916fbc5ff014f09c09effe5a1e0ca8f6d41a8789d4 ;;
    Linux-aarch64|Linux-arm64)  target=linux-arm64;  hash=d28c8a5bf0a808f0ed434a1dce8c54ae98f0371c0bd86ac58abc613f73e6643f ;;
    Darwin-x86_64)              target=darwin-x64;   hash=d1b5e999db158c62fe8f7267a4476b035d8bd93b1a605bac24a3f0dd166e3316 ;;
    Darwin-arm64)               target=darwin-arm64; hash=8294b7aa9b03997481c06babf1e8b270c859358f27da57a11509afe537ac381d ;;
    *) fail "This type of computer ($(uname -s) $(uname -m)) is not supported." ;;
  esac
  file="node-v$NODE_VERSION-$target.tar.gz"

  step "Downloading what the app needs (first run only, about 55 MB)..."
  rm -rf "$TMP_DIR"
  mkdir -p "$TMP_DIR/node" || fail "Cannot write to $APP_DIR. Move the app folder somewhere like your home folder and try again."
  local url="https://nodejs.org/dist/v$NODE_VERSION/$file"
  if command -v curl >/dev/null 2>&1; then
    curl -fL --retry 3 --progress-bar -o "$TMP_DIR/$file" "$url" || fail "Download failed. Check the internet connection and run this again."
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$TMP_DIR/$file" "$url" || fail "Download failed. Check the internet connection and run this again."
  else
    fail "Neither curl nor wget was found, so the download cannot start."
  fi

  [ "$(sha256_of "$TMP_DIR/$file")" = "$hash" ] || fail "The download is damaged. Run this again."
  tar -xzf "$TMP_DIR/$file" -C "$TMP_DIR/node" --strip-components=1 || fail "Could not unpack the download."
  rm -rf "$RUNTIME_DIR"
  mv "$TMP_DIR/node" "$RUNTIME_DIR"
  rm -rf "$TMP_DIR"
}

echo "============================================"
echo "  OrionView"
echo "============================================"

NODE="$(find_node || true)"
if [ -z "$NODE" ]; then
  install_node
  NODE="$(find_node || true)"
  [ -n "$NODE" ] || fail "Node.js could not start on this computer. The operating system may be too old."
fi
ok "Node.js $("$NODE" --version)"

"$NODE" "$APP_DIR/run.js" "$MODE" || fail "The app could not start because of the problem shown above."
