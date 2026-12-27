#!/usr/bin/env bash
# Exercise the deployed contract on testnet: release, refund, and a release
# attempt without the oracle's key. Prints the transaction hashes.
set -euo pipefail
cd "$(dirname "$0")/.."

NETWORK=testnet
CONTRACT_ID=$(sed -n 's/^CONTRACT_ID=//p' web/.env)
AMOUNT=10000000 # 1 XLM, in stroops
LOG=$(mktemp)
trap 'rm -f "$LOG"' EXIT

for name in kyauta-sender kyauta-recipient; do
  if ! stellar keys public-key "$name" >/dev/null 2>&1; then
    stellar keys generate "$name" --fund --network "$NETWORK"
  fi
done
SENDER=$(stellar keys public-key kyauta-sender)
ORACLE=$(stellar keys public-key kyauta-oracle)
RECIPIENT=$(stellar keys public-key kyauta-recipient)

# invoke <signer> <function> [args]: result on stdout, logs in $LOG
invoke() {
  local signer=$1; shift
  stellar contract invoke --id "$CONTRACT_ID" --source-account "$signer" \
    --network "$NETWORK" --send "${SEND:-yes}" -- "$@" 2>"$LOG" || { cat "$LOG" >&2; return 1; }
}
tx_hash() { grep -oE '\b[0-9a-f]{64}\b' "$LOG" | tail -1; }
create() { # <seconds until expiry>
  invoke kyauta-sender create --sender "$SENDER" --recipient "$RECIPIENT" \
    --amount "$AMOUNT" --expiry "$(($(date +%s) + $1))" --reference "kyauta/smoke-test#1"
}
expect_status() { # <id> <status number>
  SEND=no invoke kyauta-sender get --id "$1" | grep -q "\"status\":$2" ||
    { echo "FAIL: tip $1 does not have status $2" >&2; exit 1; }
}

# Created first, so it expires while the release flow runs.
REFUND_ID=$(create 30); echo "create  tip $REFUND_ID  $(tx_hash)"
EXPIRES=$(($(date +%s) + 30))

ID=$(create 3600); echo "create  tip $ID  $(tx_hash)"
# The CLI stops here because the contract asks for the oracle's signature. The
# on-chain rejection itself is covered by the unauthorised_release_fails test.
if invoke kyauta-recipient release --id "$ID" >/dev/null 2>&1 ||
  ! grep -q "Missing signing key for account $ORACLE" "$LOG"; then
  echo "FAIL: release did not ask for the oracle's signature" >&2; exit 1
fi
expect_status "$ID" 0
echo "release without the oracle's key refused, tip still open"
invoke kyauta-oracle release --id "$ID" >/dev/null; echo "release tip $ID  $(tx_hash)"
expect_status "$ID" 1

# Ledger time can trail the clock by a few seconds, hence the margin.
WAIT=$((EXPIRES + 10 - $(date +%s)))
[ "$WAIT" -le 0 ] || sleep "$WAIT"
invoke kyauta-recipient refund --id "$REFUND_ID" >/dev/null; echo "refund  tip $REFUND_ID  $(tx_hash)"
expect_status "$REFUND_ID" 2
echo "PASS"
