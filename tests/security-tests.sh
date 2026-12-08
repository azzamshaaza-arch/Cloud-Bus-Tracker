#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source infra/vars.sh
# Node orchestrates curl and parses JSON without printing credentials.
exec node tests/security-tests.js
