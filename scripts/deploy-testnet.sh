#!/usr/bin/env bash
# Build and deploy the escrow contract to testnet, then fill in web/.env.
# Creates and funds the deployer and oracle identities on first run.
# Every run deploys a NEW contract; tips in the old one stay there.
set -euo pipefail
cd "$(dirname "$0")/.."

NETWORK=testnet
DEPLOYER=kyauta-deployer
ORACLE=kyauta-oracle
ENV_FILE=web/.env
WASM=target/wasm32v1-none/release/tip_escrow.wasm

# Set KEY=value in web/.env, leaving every other line alone.
set_env() {
  local rest
  rest=$(grep -v "^$1=" "$ENV_FILE" || true)
  printf '%s\n%s=%s\n' "$rest" "$1" "$2" > "$ENV_FILE"
}

for name in "$DEPLOYER" "$ORACLE"; do
  if ! stellar keys public-key "$name" >/dev/null 2>&1; then
    stellar keys generate "$name" --fund --network "$NETWORK"
  fi
done

stellar contract build
ORACLE_ADDRESS=$(stellar keys public-key "$ORACLE")
TOKEN_ID=$(stellar contract id asset --asset native --network "$NETWORK")
CONTRACT_ID=$(stellar contract deploy --wasm "$WASM" \
  --source-account "$DEPLOYER" --network "$NETWORK" \
  -- --oracle "$ORACLE_ADDRESS" --token "$TOKEN_ID")

umask 077
[ -f "$ENV_FILE" ] || cp web/.env.example "$ENV_FILE"
chmod 600 "$ENV_FILE"
set_env CONTRACT_ID "$CONTRACT_ID"
set_env TOKEN_ID "$TOKEN_ID"
set_env ORACLE_SECRET "$(stellar keys secret "$ORACLE")"

echo
echo "Contract: $CONTRACT_ID"
echo "Token:    $TOKEN_ID (native XLM)"
echo "Oracle:   $ORACLE_ADDRESS"
echo "Explorer: https://stellar.expert/explorer/testnet/contract/$CONTRACT_ID"
echo "Saved to $ENV_FILE, including ORACLE_SECRET (not shown)."
