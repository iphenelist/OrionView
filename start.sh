#!/usr/bin/env bash
# Kept for existing shortcuts: setup_linux.sh sets up whatever is missing, then starts the app.
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/setup_linux.sh"
