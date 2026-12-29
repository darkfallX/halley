#!/usr/bin/env bash
# Builds the Varial wallet (formerly Freighter) with a fair minimum on its signing screen. Needs git, Node 22 and corepack.
#   bash examples/varial/build.sh <empty folder>
# Then open chrome://extensions, switch on developer mode, and load <folder>/wallet/extension/build.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$1" && cd "$1"
at=5a67fd84b55d79dbef43d8d4649eca59b5a9fd0a

node "$here/../../packages/sdk/pack.ts" .

git init -q wallet && cd wallet
git fetch -q --depth 1 https://github.com/stellar/freighter "$at"
git -c advice.detachedHead=false checkout -q FETCH_HEAD
git apply "$here/fair-minimum.patch"

corepack enable
export INDEXER_URL="${INDEXER_URL:-http://indexer.invalid}" INDEXER_V2_URL="${INDEXER_V2_URL:-http://indexer.invalid}"
yarn workspace extension add "halley-sdk@file:../../halley-sdk.tgz"
yarn setup
yarn build:freighter-api
yarn build:extension
