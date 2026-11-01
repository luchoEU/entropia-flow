#!/usr/bin/env bash
# Start a build, or cancel a specific build: build-trigger.sh cancel BUILD_ID
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
exec node "$SCRIPT_DIR/build-client.js" "${@:-start}"
