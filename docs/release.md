# What this release is

One dollar, in permanent orbit around Stellar. Made for Stellar Hacks: Full Orbit. [See it flying](https://orbitapi-production-374bf4ee.up.railway.app).

## What really ran, and what did not
| | |
|---|---|
| **Ran on Stellar's test network** | The laps, the guard and its refusals, the treasury, the thirteen experiments, the eight trips through real apps and the Full Orbit. Transactions are in every receipt under `evidence/`. On a public server since 25 December 2026 |
| **Ran on another test network** | A dollar that went to Arc and back over Circle's bridge |
| **Only looked at** | The real Stellar network: prices, pools, issuers, contract events and other people's swaps |
| **Worked out, not done** | What would happen to a real dollar, at any size. It is a quote at one moment, not a trade |
| **Run again** | The swap of 24 December 2026, with the real amounts and Soroswap's own code, in test coins |
| **Recorded** | The February, August and December 2026 incidents, from the original ledgers |
| **Stand-ins of ours** | The dollar, the euro, the exchanges, price feeds, vault, bridge and shop in the laps and the experiments |
| **Real money** | Never switched on, never signed for, never sent. This version cannot send it. [How it is kept off](real-money.md) |

Tried on computers that had never seen it: Linux and Windows on 28 December 2026, macOS on 27 December. Each started from nothing, made its own accounts in under two minutes, sent dollars home, checked a receipt, broke a pool, went through Soroswap, and passed every page check. 8 of 8 steps on all three. [Their reports](fresh-copies). [The trial](../.github/workflows/fresh-copy.yml) can be run again by hand.

## After an update
Open [`/v1/send?from=USDC&to=EURC&amount=1000`](https://orbitapi-production-374bf4ee.up.railway.app/v1/send?from=USDC&to=EURC&amount=1000) and run `node examples/payout/pay.ts --amount 1000`. Both must give an answer of today. Then `node exam.mjs`, and `pnpm orbit laps`.

## Whose work it is
All the code in `apps`, `packages`, `contracts` and the tests was written for this event, from 23 December 2026. Nothing was brought from an earlier project. The history shows it.

It stands on the work of others, each under its own licence. `pnpm licenses list` prints them all.

| What | Licence |
|---|---|
| Stellar SDK for JavaScript, Soroban SDK for Rust, Smart Account Kit, x402 | Apache-2.0 |
| Stellar MPP and mppx, the private token library, React, React Router, Fastify, Vite, Vitest | MIT |
| Biome | MIT or Apache-2.0 |
| axe-core, only in our own checks, and Lightning CSS, only while building | MPL-2.0 |
| PGlite, which is PostgreSQL inside the program | Apache-2.0 |
| Nunito, the lettering | SIL Open Font Licence 1.1 |
| Historic ledgers | Stellar's public archive on AWS |

Halley's own code is [MIT](../LICENSE).
