#!/usr/bin/env bash
# Puts the add-on beside a real wallet, in a real browser. The wallet is Varial (formerly Freighter), built from its own code with
# nothing changed. Needs git, Node 22 and corepack.
#   bash apps/addon/check/wallet.sh <empty folder>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$1" && cd "$1"
at=5a67fd84b55d79dbef43d8d4649eca59b5a9fd0a

# The test gives the price itself, so that the numbers are the same every time.
node "$here/../build.ts" . --server http://127.0.0.1:9797
export HALLEY_ADDON="$here/../dist/halley-addon"

git init -q wallet && cd wallet
git fetch -q --depth 1 https://github.com/stellar/freighter "$at"
git -c advice.detachedHead=false checkout -q FETCH_HEAD
corepack enable
export INDEXER_URL="${INDEXER_URL:-http://indexer.invalid}" INDEXER_V2_URL="${INDEXER_V2_URL:-http://indexer.invalid}"
yarn install --immutable
yarn setup
yarn build:freighter-api
yarn build:extension
git diff --exit-code -- extension/src @shared extension/public

cp "$here/wallet.pw.ts" extension/e2e-tests/halleyAddon.test.ts
cd extension
npx playwright install --with-deps chromium
npx playwright test e2e-tests/halleyAddon.test.ts --workers=1 --retries=1
