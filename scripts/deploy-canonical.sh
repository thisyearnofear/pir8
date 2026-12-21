#!/usr/bin/env bash
# Deploy pir8-game to the CANONICAL devnet program ID.
#
# Why this exists: programs/pir8-game/target/deploy/pir8_game-keypair.json
# does NOT match the canonical program (2TZwkCc8ffz...). A bare
# `solana program deploy` / `anchor deploy` would publish to the keypair's
# address instead of upgrading the live program. Always pass --program-id.
set -euo pipefail

CANONICAL_PROGRAM_ID="2TZwkCc8ffz7NGWYF3koXyRm75DHq9VL9kvHxXZu8kLy"
SO="programs/pir8-game/target/deploy/pir8_game.so"
URL="${SOLANA_URL:-devnet}"

if [ ! -f "$SO" ]; then
  echo "Missing $SO — build an sBPFv3 artifact in the remote build environment, for example:" >&2
  echo "  cargo-build-sbf --no-rustup-override --tools-version v1.58 --arch v3 --manifest-path programs/pir8-game/Cargo.toml" >&2
  exit 1
fi

# Devnet now rejects pre-v3 program deployments (SIMD-0500). Use a current
# Agave/Solana CLI; older 2.x/3.x clients can reject a valid v3 artifact
# before the transaction reaches the cluster.
CLI_VERSION=$(solana --version 2>/dev/null | awk '{print $2}')
CLI_MAJOR=${CLI_VERSION%%.*}
if [ -z "$CLI_MAJOR" ] || [ "$CLI_MAJOR" -lt 4 ]; then
  echo "Solana CLI >= 4 is required on current devnet; found: ${CLI_VERSION:-unknown}" >&2
  exit 1
fi

# Current devnet sets ProgramData to the ELF length during upgrade
# (SIMD-0433), so no manual `program extend` is needed. Keep the exact data
# length parser here for the preflight printout: the output is
# `Data Length: 427400 (0x68588) bytes`, not `427400 bytes`.
CURRENT_BYTES=$(solana program show "$CANONICAL_PROGRAM_ID" --url "$URL" 2>/dev/null | sed -n 's/^Data Length: \([0-9][0-9]*\).*/\1/p' | head -1)
SO_BYTES=$(wc -c < "$SO" | tr -d ' ')
echo "Program data length: ${CURRENT_BYTES:-unknown} bytes; artifact: $SO_BYTES bytes"

solana program deploy "$SO" --program-id "$CANONICAL_PROGRAM_ID" --url "$URL"
