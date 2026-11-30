#!/usr/bin/env bash
# End-to-end tests: serves the app, starts the mock Gitea API, runs e2e.js in headless Chromium.
# Needs Playwright with Chromium. If it is not installed globally, point NODE_PATH to a
# node_modules folder that contains it, for example:
#   NODE_PATH=/path/to/project/node_modules tests/e2e/run-e2e.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WORK="$(mktemp -d)"
APP_PID=""
MOCK_PID=""

cleanup() {
  [ -n "$APP_PID" ] && kill "$APP_PID" 2>/dev/null || true
  [ -n "$MOCK_PID" ] && kill "$MOCK_PID" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

python3 -I "$HERE/make-claps-wav.py" "$WORK/claps.wav"
python3 -m http.server 8765 --bind 127.0.0.1 --directory "$ROOT" >/dev/null 2>&1 &
APP_PID=$!
python3 -I "$HERE/mock-gitea.py" "$WORK/received.txt" 8766 http://127.0.0.1:8765 &
MOCK_PID=$!
sleep 1

node "$HERE/e2e.js" "$WORK/claps.wav" "$WORK/received.txt"
