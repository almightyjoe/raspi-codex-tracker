#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
PORT="${PORT:-3017}"
HOST="${HOST:-127.0.0.1}"
URL="http://${HOST}:${PORT}"
LOG_FILE="${LOG_FILE:-/tmp/joedex-desktop.log}"

is_running() {
  curl -fsS "${URL}/api/health" >/dev/null 2>&1
}

open_browser() {
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "${URL}" >/dev/null 2>&1
    return $?
  fi
  if command -v sensible-browser >/dev/null 2>&1; then
    sensible-browser "${URL}" >/dev/null 2>&1
    return $?
  fi
  return 1
}

report_error() {
  local message="$1"
  if command -v notify-send >/dev/null 2>&1; then
    notify-send "AI-Joe Desktop" "${message}" >/dev/null 2>&1 || true
  fi
  printf '%s\n' "${message}" >>"${LOG_FILE}"
}

if ! is_running; then
  nohup node server.js >"${LOG_FILE}" 2>&1 &
  for _ in $(seq 1 30); do
    if is_running; then
      break
    fi
    sleep 0.25
  done
fi

if ! is_running; then
  report_error "AI-Joe Desktop failed to start. Check ${LOG_FILE}"
  exit 1
fi

if ! open_browser; then
  report_error "AI-Joe Desktop is running at ${URL}, but automatic browser launch failed."
  exit 1
fi

echo "AI-Joe Desktop ready at ${URL}"
