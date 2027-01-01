#!/usr/bin/env bash
# =============================================================================
# AI Studio — restart script
#
# Stops everything (FastAPI backend + Vite dev server, if running), optionally
# rebuilds the React UI, and starts the stack again.
#
# Usage:
#   ./restart.sh              stop → rebuild React UI → start backend
#   ./restart.sh --no-build   stop → start backend (reuse existing frontend-react/dist)
#   ./restart.sh --dev        stop → rebuild → start backend + Vite dev server
#   ./restart.sh stop         stop everything and exit
#
# The backend port comes from ORCH_PORT (default 8000); the Vite dev server
# runs on 5173 and proxies API calls to the backend.
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

PORT="${ORCH_PORT:-8000}"
DEV_PORT=5173
LOG_FILE="$SCRIPT_DIR/server.log"
VITE_LOG="$SCRIPT_DIR/frontend-react/vite.log"

BUILD_UI=1
START_DEV=0
STOP_ONLY=0

for arg in "$@"; do
  case "$arg" in
    --no-build) BUILD_UI=0 ;;
    --dev)      START_DEV=1 ;;
    stop)       STOP_ONLY=1 ;;
    *)          echo "Unknown option: $arg" >&2; exit 1 ;;
  esac
done

# ---------------------------------------------------------------------------
# Stop
# ---------------------------------------------------------------------------

stop_port() {
  local port="$1" label="$2"
  local pids
  # Only match the process(es) LISTENing on the port. Without -sTCP:LISTEN,
  # lsof also returns browsers/clients connected to the port, which would
  # get killed too.
  pids="$(lsof -ti tcp:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  if [ -z "$pids" ]; then
    echo "• Nothing running on port $port ($label)"
    return 0
  fi
  echo "• Stopping $label (port $port): PID $(echo "$pids" | tr '\n' ' ')"
  kill $pids 2>/dev/null || true
  for _ in 1 2 3 4 5; do
    sleep 1
    # Explicit `return 0`: a bare `return` here would propagate lsof's
    # non-zero "no process found" exit status, and `set -e` would kill the
    # whole script silently right after stopping the stack.
    if ! lsof -ti tcp:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
      return 0
    fi
  done
  pids="$(lsof -ti tcp:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  if [ -n "$pids" ]; then
    echo "• Force-killing $label: PID $(echo "$pids" | tr '\n' ' ')"
    kill -9 $pids 2>/dev/null || true
  fi
  return 0
}

echo "== Stopping stack =="
stop_port "$PORT" "backend"
stop_port "$DEV_PORT" "vite dev server"

if [ "$STOP_ONLY" -eq 1 ]; then
  echo "== Done (stop only) =="
  exit 0
fi

# ---------------------------------------------------------------------------
# Build the React UI (optional)
# ---------------------------------------------------------------------------

if [ "$BUILD_UI" -eq 1 ]; then
  if [ ! -d "$SCRIPT_DIR/frontend-react" ] || ! command -v npm >/dev/null 2>&1; then
    echo "• Skipping UI build (frontend-react or npm not available)"
  else
    echo "== Building React UI =="
    (cd frontend-react && npm run build)
    echo "• UI built into frontend-react/dist"
  fi
fi

# ---------------------------------------------------------------------------
# Start the backend
# ---------------------------------------------------------------------------

if [ ! -d "$SCRIPT_DIR/venv" ]; then
  echo "Error: Virtual environment not found. Please run ./setup.sh first." >&2
  exit 1
fi
# shellcheck disable=SC1091
source "$SCRIPT_DIR/venv/bin/activate"

echo "== Starting backend on port $PORT =="
: > "$LOG_FILE"
ORCH_PORT="$PORT" nohup python backend/main.py >> "$LOG_FILE" 2>&1 &
BACKEND_PID=$!

echo -n "• Waiting for health check"
for _ in $(seq 1 30); do
  if curl -sf "http://localhost:$PORT/health" >/dev/null 2>&1; then
    echo " — OK"
    break
  fi
  echo -n "."
  sleep 1
  if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
    echo ""
    echo "Error: backend exited early. Last log lines:" >&2
    tail -20 "$LOG_FILE" >&2
    exit 1
  fi
done

if ! curl -sf "http://localhost:$PORT/health" >/dev/null 2>&1; then
  echo ""
  echo "Error: backend did not become healthy in time. Last log lines:" >&2
  tail -20 "$LOG_FILE" >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# Start the Vite dev server (optional)
# ---------------------------------------------------------------------------

if [ "$START_DEV" -eq 1 ]; then
  if command -v npm >/dev/null 2>&1 && [ -d "$SCRIPT_DIR/frontend-react/node_modules" ]; then
    echo "== Starting Vite dev server on port $DEV_PORT =="
    (cd frontend-react && nohup npm run dev > "$VITE_LOG" 2>&1 &)
    echo "• Dev UI: http://localhost:$DEV_PORT (API proxied to backend)"
  else
    echo "• Skipping Vite dev server (run 'npm install' in frontend-react first)"
  fi
fi

echo ""
echo "== Stack is up =="
echo "   UI (production build): http://localhost:$PORT"
if [ "$START_DEV" -eq 1 ]; then
  echo "   UI (dev server):         http://localhost:$DEV_PORT"
fi
echo "   Backend log:            $LOG_FILE"
