# What this release is

One dollar, in permanent orbit around Stellar. Made for Stellar Hacks: Full Orbit. [See it flying](https://orbitapi-production-374bf4ee.up.railway.app).

## What really ran, and what did not
| | |
|---|---|
| **Ran on Stellar's test network** | The laps, the guard and its refusals, the treasury, the twelve experiments, the eight trips through real apps and the Full Orbit. Transactions are in every receipt under `evidence/`. On a public server since 25 December 2026 |
| **Ran on another test network** | A dollar that went to Arc and back over Circle's bridge |
| **Only looked at** | The real Stellar network: prices, pools, issuers and contract events |
| **Worked out, not done** | What would happen to a real dollar, at any size. It is a quote at one moment, not a trade |
| **Recorded** | The February, August and December 2026 incidents, from the original ledgers |
| **Stand-ins of ours** | The dollar, the euro, the exchanges, price feeds, vault, bridge and shop in the laps and the experiments |
| **Real money** | Never switched on, never signed for, never sent. This version cannot send it. [What is missing](real-money.md) |

Tried on computers that had never seen it, on 24 December 2026: Linux, macOS and Windows. Each started from nothing, made its own accounts in under two minutes, sent dollars home, checked a receipt, broke a pool, went through Soroswap, and passed every page check. 8 of 8 steps on all three. [Their reports](fresh-copies). [The trial](../.github/workflows/fresh-copy.yml) can be run again by hand.

## What is missing
- **A long public record.** The public copy began on 25 December 2026. It has [one full day](first-public-day.md) without a failure, which is still short. It is one server, on a trial plan.
- **A real outage.** We broke things on purpose, also in secret. No real one has been caught on the test network.
- **Outside voices.** No wallet team or treasury has tried it yet, so whether they want it is our belief, not a finding.
- **Independent reporters.** We run all three, so together they are one party.
- **An audit.** Nobody outside has checked the contracts.
- **A phone passkey.** The smart-account trip uses passkeys made in software.

## After an update
Open [`/v1/send?from=USDC&to=EURC&amount=1000`](https://orbitapi-production-374bf4ee.up.railway.app/v1/send?from=USDC&to=EURC&amount=1000) and run `node examples/payout/pay.ts --amount 1000`. Both must give an answer of today. Then `node exam.mjs`, and `pnpm orbit laps`.

## Whose work it is
All the code in `apps`, `packages`, `contracts` and the tests was written for this event, from 23 December 2026. Nothing was brought from an earlier project. The history shows it.

It stands on the work of others, each under its own licence. `pnpm licenses list` prints them all.

| What | Licence |
|---|---|
| Stellar SDK for JavaScript, Soroban SDK for Rust, Smart Account Kit, x402 | Apache-2.0 |
| Stellar MPP and mppx, the private token library, React, React Router, three.js, Fastify, Vite, Vitest | MIT |
| Biome | MIT or Apache-2.0 |
| axe-core, only in our own checks, and Lightning CSS, only while building | MPL-2.0 |
| PGlite, which is PostgreSQL inside the program | Apache-2.0 |
| Pictures of the Earth, the Moon and the stars | NASA, free to use |
| The clouds | Solar System Scope, CC BY 4.0 |
| Historic ledgers | Stellar's public archive on AWS |

Halley's own code is [MIT](../LICENSE).
