#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." &>/dev/null && pwd)"
RUNTIME_DIR="$ROOT_DIR/.fiber-runtime"
CKB_DATA="$RUNTIME_DIR/ckb-data"
PID_FILE="$RUNTIME_DIR/pids.txt"

find_bin() {
  local name="$1"
  for candidate in \
    "$ROOT_DIR/.fiber-bin/$name" \
    "$ROOT_DIR/../events/fiber-network-2026-probe/bin/$name" \
    "$(command -v "$name" 2>/dev/null || true)"; do
    if [[ -n "$candidate" && -x "$candidate" ]]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

cmd_down() {
  if [[ -f "$PID_FILE" ]]; then
    while read -r pid; do
      kill "$pid" 2>/dev/null || true
    done < "$PID_FILE"
    rm -f "$PID_FILE"
    echo "Stopped Outbid Fiber devnet processes."
  else
    echo "No PID file found."
  fi
}

cmd_status() {
  for port in 8114 28227 28228 28229 28230; do
    if curl -sSf -X POST "http://127.0.0.1:$port" -H 'Content-Type: application/json' \
      -d '{"id":1,"jsonrpc":"2.0","method":"node_info","params":[]}' >/dev/null 2>&1 || \
       curl -sSf -X POST "http://127.0.0.1:$port" -H 'Content-Type: application/json' \
      -d '{"id":1,"jsonrpc":"2.0","method":"get_tip_block_number","params":[]}' >/dev/null 2>&1; then
      echo "  port $port: UP"
    else
      echo "  port $port: DOWN"
    fi
  done
}

cmd_up() {
  cmd_down >/dev/null 2>&1 || true

  CKB_BIN="$(find_bin ckb || true)"
  FNN_BIN="$(find_bin fnn || true)"
  if [[ -z "$CKB_BIN" || -z "$FNN_BIN" ]]; then
    echo "Missing ckb or fnn binaries. Place fnn v0.10.1 and ckb v0.210.0 in .fiber-bin/ or PATH." >&2
    exit 1
  fi

  echo "Using ckb: $CKB_BIN"
  echo "Using fnn: $FNN_BIN"

  rm -rf "$RUNTIME_DIR"
  mkdir -p "$RUNTIME_DIR"

  "$CKB_BIN" init -C "$CKB_DATA" -c dev --force --ba-arg 0xc8328aabcd9b9e8e64fbc566c4385c3bdeb219d7 >/dev/null
  sed "s|../../deploy/contracts|$ROOT_DIR/scripts/contracts|g" "$ROOT_DIR/scripts/dev.toml" > "$CKB_DATA/specs/dev.toml"
  sed -i.bak 's/\("Debug"\)/\1, "IntegrationTest"/' "$CKB_DATA/ckb.toml"

  "$CKB_BIN" run -C "$CKB_DATA" --indexer > "$RUNTIME_DIR/ckb.log" 2>&1 &
  echo $! >> "$PID_FILE"

  for _ in $(seq 1 40); do
    if curl -sSf -X POST http://127.0.0.1:8114 -H 'Content-Type: application/json' \
      -d '{"id":1,"jsonrpc":"2.0","method":"get_tip_block_number","params":[]}' >/dev/null 2>&1; then
      break
    fi
    sleep 0.25
  done

  node "$ROOT_DIR/scripts/fund-devnet.mjs" prepare

  for name in seller bidder_a bidder_b bidder_c; do
    FIBER_SECRET_KEY_PASSWORD="probe" RUST_LOG="info,fnn=info" \
      "$FNN_BIN" -d "$RUNTIME_DIR/nodes/$name" > "$RUNTIME_DIR/fnn-$name.log" 2>&1 &
    echo $! >> "$PID_FILE"
  done

  for port in 28227 28228 28229 28230; do
    for _ in $(seq 1 60); do
      if curl -sSf -X POST "http://127.0.0.1:$port" -H 'Content-Type: application/json' \
        -d '{"id":1,"jsonrpc":"2.0","method":"node_info","params":[]}' >/dev/null 2>&1; then
        break
      fi
      sleep 0.25
    done
  done

  node "$ROOT_DIR/scripts/fund-devnet.mjs" channels
  echo "Outbid 4-node Fiber devnet is UP (runtime: .fiber-runtime/runtime.json)."
}

case "${1:-up}" in
  up) cmd_up ;;
  serve)
    trap 'cmd_down' EXIT INT TERM
    cmd_up
    echo "Fiber devnet running in foreground (Ctrl+C to stop)..."
    wait
    ;;
  test-live)
    trap 'cmd_down >/dev/null 2>&1 || true' EXIT INT TERM
    cmd_up
    node --import tsx --test "$ROOT_DIR/server/test/fiberLive.test.ts"
    ;;
  smoke)
    trap 'cmd_down >/dev/null 2>&1 || true' EXIT INT TERM
    cmd_up
    node "$ROOT_DIR/scripts/e2e-smoke.mjs"
    ;;
  down) cmd_down ;;
  status) cmd_status ;;
  *) echo "Usage: bash scripts/fiber-devnet.sh [up|serve|test-live|down|status]" >&2; exit 1 ;;
esac
