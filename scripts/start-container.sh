#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/app"
DATA_DIR="${OUTBID_DATA_DIR:-/data}"
MODE="${OUTBID_MODE:-}"

if [[ -z "$MODE" ]]; then
  if [[ -n "${FIBER_SELLER_KEY:-}" && -n "${FIBER_BIDDER_A_KEY:-}" && -n "${FIBER_BIDDER_B_KEY:-}" ]]; then
    MODE="testnet"
  else
    MODE="devnet"
  fi
fi

PIDS=()
cleanup() {
  echo "Shutting down Outbid services cleanly..."
  for pid in "${PIDS[@]:-}"; do
    kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
}
trap cleanup EXIT INT TERM

wait_rpc() {
  local port="$1"
  local method="$2"
  for _ in $(seq 1 90); do
    if curl -sSf -X POST "http://127.0.0.1:$port" -H 'Content-Type: application/json' \
      -d "{\"id\":1,\"jsonrpc\":\"2.0\",\"method\":\"$method\",\"params\":[]}" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  echo "ERROR: RPC on port $port ($method) failed to become ready" >&2
  return 1
}

echo "=== Starting Outbid Container (OUTBID_MODE=$MODE) ==="

if [[ "$MODE" == "testnet" ]]; then
  export OUTBID_TESTNET_DIR="$DATA_DIR/testnet"
  mkdir -p "$OUTBID_TESTNET_DIR"

  node "$APP_DIR/scripts/setup-testnet.mjs" fund

  for role in seller bidder_a bidder_b bidder_c; do
    FIBER_SECRET_KEY_PASSWORD="${FIBER_SECRET_KEY_PASSWORD:-outbid-fly}" \
      RUST_LOG="info,fnn=info" \
      fnn -d "$OUTBID_TESTNET_DIR/nodes/$role" > "$OUTBID_TESTNET_DIR/fnn-$role.log" 2>&1 &
    PIDS+=($!)
  done

  wait_rpc 28227 node_info
  wait_rpc 28228 node_info
  wait_rpc 28229 node_info
  wait_rpc 28230 node_info

  node "$APP_DIR/scripts/setup-testnet.mjs" channels

  export FIBER_RUNTIME_PATH="$OUTBID_TESTNET_DIR/runtime.json"
else
  # 1-flag fallback: self-contained CKB 0.210.0 + 3 fnn v0.10.1 devnet
  export RUNTIME_DIR="$APP_DIR/.fiber-runtime"
  CKB_DATA="$RUNTIME_DIR/ckb-data"
  rm -rf "$RUNTIME_DIR"
  mkdir -p "$RUNTIME_DIR"

  ckb init -C "$CKB_DATA" -c dev --force --ba-arg 0xc8328aabcd9b9e8e64fbc566c4385c3bdeb219d7 >/dev/null
  sed "s|../../deploy/contracts|$APP_DIR/scripts/contracts|g" "$APP_DIR/scripts/dev.toml" > "$CKB_DATA/specs/dev.toml"
  sed -i 's/\("Debug"\)/\1, "IntegrationTest"/' "$CKB_DATA/ckb.toml"

  ckb run -C "$CKB_DATA" --indexer > "$RUNTIME_DIR/ckb.log" 2>&1 &
  PIDS+=($!)
  wait_rpc 8114 get_tip_block_number

  node "$APP_DIR/scripts/fund-devnet.mjs" prepare

  for role in seller bidder_a bidder_b bidder_c; do
    FIBER_SECRET_KEY_PASSWORD="probe" RUST_LOG="info,fnn=info" \
      fnn -d "$RUNTIME_DIR/nodes/$role" > "$RUNTIME_DIR/fnn-$role.log" 2>&1 &
    PIDS+=($!)
  done

  wait_rpc 28227 node_info
  wait_rpc 28228 node_info
  wait_rpc 28229 node_info
  wait_rpc 28230 node_info

  node "$APP_DIR/scripts/fund-devnet.mjs" channels
  export FIBER_RUNTIME_PATH="$RUNTIME_DIR/runtime.json"
fi

export OUTBID_STATE_PATH="$DATA_DIR/state.json"
echo "Starting Outbid HTTP/SSE server on 0.0.0.0:${PORT:-3000} (state: $OUTBID_STATE_PATH)..."
node "$APP_DIR/dist/server/index.js" &
SERVER_PID=$!
PIDS+=($SERVER_PID)
wait "$SERVER_PID"
