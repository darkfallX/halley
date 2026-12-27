# Contributing to Halley

Thank you for looking. A bug report, a question or a fix are all welcome.

## Set up
```sh
corepack enable
pnpm install
pnpm demo
```
You need Node 22.18 or newer. For the contracts also Rust 1.99.1 and Stellar CLI 30.

## Before you send a change
```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm release:check       # do the guides still match the program?
pnpm test:contracts      # only if you touched contracts/
```
GitHub runs the same on every push.

## The rules that keep the money straight
- **Amounts are whole numbers** of the smallest unit: `bigint` in the program, text in JSON. Never a floating point number.
- **"We could not find out" is never "it is broken"**, and never "it is fine".
- **Save the hash of a transaction before you send it.** Make a new one only when the old one is proven dead.
- **Break only what the experiment made.** A contract with a fault switch refuses to exist outside the test network.
- **Only `packages/mirror` talks to the real network.** It reads. It never loads a key.
- **A new claim needs a test**, a line in `apps/cli/src/check.ts` and a row in `docs/what-works.md`.
- **A published database step or rule is never edited.** Add a new one.

## Where to start
A new kind of break lives in `packages/blind`, a new place to trade in `packages/market`, and a new trip through an app in `packages/journeys`. Each has tests beside it that show the shape.

## Style
Biome formats the code: `pnpm format`. Words on the page and in the guides are short and plain. Say what a number was measured with.
