# What works, piece by piece

Every row says how far it was tested, where the code is, and how to see it yourself. `pnpm release:check` fails if a file or a command named here does not exist.

| Word | Means |
|---|---|
| **test network** | It ran on Stellar's test network, and strangers can look the transactions up |
| **real network, watched** | It reads the real network. It sends nothing |
| **real network, worked out** | A calculation from real data. No trade was made |
| **this computer** | It ran here, without a network |

## The six parts
| Part | How far | Code | See it | Record |
|---|---|---|---|---|
| The live dollar: laps by themselves, and yours | test network | `apps/api/src/engine.ts` | `pnpm orbit run` | `evidence/d67c879c-2e86-4de1-b15b-bd35b0b40532` |
| Every dollar counted again from Stellar alone, the lost one included | test network | `packages/routes/src/recount.ts` | `pnpm orbit laps` | `evidence/recount/2026-12-26.json` |
| A dollar that was away when the server died is fetched home | test network | `packages/routes/src/late.ts` | `pnpm test packages/routes/test/late.test.ts` | `docs/evidence-register.md` |
| A server that hangs ends itself, so that its host starts it again. Not yet seen in a container | this computer | `apps/api/src/watchdog.ts` | `pnpm test apps/api/test/watchdog.test.ts` | `docs/running-halley.md` |
| The real network beside it | real network, watched | `packages/mirror` | `pnpm orbit mirror` | `evidence/mainnet/2026-12-23-first-look.json` |
| Incidents on the real network, each with its place, its reason and the look that shows it | real network, watched | `packages/alerts` | `pnpm orbit incidents` | `apps/api/test/mirror.test.ts` |
| Warnings when Stellar closes no ledgers, when USDC is more than 1% away from a dollar, and when a contract we watch runs new code. Tried with made-up answers only | real network, watched | `packages/mirror/src/signs.ts` | `pnpm orbit mirror` | `packages/mirror/test/mirror.test.ts` |
| A quantum-safe stamp on Stellar for the receipts of visitors' dollars and hourly trips (Protocol 30, ML-DSA-65 checked by a contract) | test network | `contracts/receipt-notary` | `pnpm test apps/api/test/notary.test.ts` | `evidence/c01e39bd-19fa-4c51-b055-d458b203f372` |
| How much can go, on our pools | test network | `packages/market` | `pnpm orbit capacity --lab` | `evidence/capacity/depth-v1.json` |
| How much can go, for real dollars | real network, worked out | `packages/market` | `pnpm orbit capacity --from USDC --to EURC` | `evidence/mainnet/2026-12-23-limits.json` |
| Replay of February and August 2026 | this computer | `packages/history` | `pnpm orbit replay --dataset february` | `datasets/february.json` |
| Replay of 6 December 2026, six pools emptied | this computer | `packages/history` | `pnpm orbit replay --dataset december` | `datasets/december.json` |
| The moments of both incidents, in front of our contracts | test network | `apps/cli/src/incident-drill.ts` | `pnpm orbit replay --dataset august` | `evidence/incidents/testnet.json` |
| Break a private copy in secret, thirteen ways | test network | `packages/blind` | `node exam.mjs` | `evidence/exam/README.md` |
| Pause a saved list after repeated connection failures | this computer | `exam.mjs` | `pnpm test packages/blind` | `packages/blind/test/exam.test.ts` |
| Real swaps of the last seven days, each next to what it was worth on Stellar's own exchange | real network, watched | `packages/mirror/src/swap-watch.ts` | `pnpm orbit swaps` | `evidence/swaps/2026-12-28-week.json` |
| Halley's price, written on Stellar's test network every minute, and marked by every real swap that comes after it | test network | `apps/api/src/marks.ts` | `GET /v1/marks` | `apps/api/test/marks.test.ts` |
| A fair price as the lower of two: outside, and on Stellar's own exchange | this computer | `packages/sdk/src/swaps.ts` | `node apps/cli/src/two-prices.ts` | `evidence/swaps/two-prices.json` |
| Raise the least of a swap before anybody signs it, and change nothing else. For Soroswap, Aquarius and Stellar's own exchange | this computer | `packages/sdk/src/minimum.ts` | `pnpm test packages/mirror/test/minimum.test.ts` | `packages/mirror/test/minimum.test.ts` |
| Thirty real swaps run again: 12 of the 15 that lost are cancelled, $39.51 of $40.94, and 15 fair ones go through | test network | `apps/cli/src/thirty.ts` | `node apps/cli/src/thirty.ts --verify` | `evidence/swaps/thirty.json` |
| Eleven of the 15 swaps from dollars to euros of one week, run again: the one that lost is cancelled, and ten fair ones go through | test network | `apps/cli/src/euros.ts` | `node apps/cli/src/euros.ts --verify` | `evidence/swaps/dollars-to-euros.json` |
| After a no: what six refused amounts would have brought soon after, on Stellar's own exchange | real network, worked out | `apps/cli/src/after.ts` | `node apps/cli/src/after.ts` | `evidence/swaps/after-a-no.json` |
| A real wallet, Varial, with a fair least on its signing screen | this computer | `examples/varial` | `bash examples/varial/build.sh <folder>` | `examples/varial/fair-minimum.patch` |
| A browser add-on that raises the least of a swap on its way from an exchange's site to the wallet. Without a fresh price the swap waits until the user chooses. Pressed on the test sites of Soroswap and Aquarius, and beside a real wallet that nobody changed | test network | `apps/addon` | `pnpm test apps/addon` | `evidence/swaps/addon.json` |
| What one account's own swaps lost, at any exchange and inside payments, for whoever pastes it | real network, worked out | `packages/mirror/src/account.ts` | `pnpm orbit swaps <account or transaction>` | `evidence/swaps/2026-12-29-one-account.json` |
| The real loss of 24 December, worked out again from Stellar's own records | real network, worked out | `packages/mirror/src/swaps.ts` | `pnpm orbit swaps verify` | `evidence/swaps/2026-12-24.json` |
| The same swap once more, with Soroswap's own code and the same amounts | test network | `packages/lab/src/real-swap.ts` | `pnpm orbit experiment --scenario real-swap` | `evidence/experiments/real-swap` |
| The Failure Lab, twelve faults | test network | `packages/lab` | `pnpm orbit experiment --scenario poor-execution` | `evidence/experiments/poor-execution` |
| The guard, the rules and the treasury that asks first | test network | `contracts/orbit-guard` | `pnpm test:contracts` | `config/testnet/manifest.json` |
| May this much go now? Go, wait or cannot tell | real network, worked out | `packages/mirror/src/send.ts` | `GET /v1/send?from=USDC&to=EURC&amount=1000` | `evidence/mainnet/2026-12-26-send-go.json` |
| Both sets of contract addresses checked against the saved code | test network | `apps/cli/src/contracts.ts` | `pnpm testnet:verify` | `apps/cli/test/deployed.test.ts` |
| Compare the exact amounts offered for a payout | real network, watched | `apps/web/src/lib/comparison.ts` | `node examples/payout/pay.ts --amount 1000` | `evidence/mainnet/2026-12-26-send-go.json` |
| Recorded Pool C swap, including the two minimums and actual delivery | test network | `exam.mjs` | `node exam.mjs --recheck evidence/exam/pool-c.json` | `evidence/exam/pool-c.json` |
| Quotes for 1,000 USDC in EURC against the reference price, on the front page and as a live picture | real network, worked out | `packages/sdk/src/losses.ts` | `GET /v1/losses.svg` | `apps/api/test/picture.test.ts` |
| Aquarius, as a place and as a watched way. One pool for each pair | real network, watched | `packages/mirror/src/lap.ts` | `pnpm orbit mirror --route R11` | `config/mainnet/watch.json` |
| A payout program that asks first | real network, worked out | `examples/payout` | `node examples/payout/pay.ts --amount 1000` | `packages/sdk/test/may-pay.test.ts` |
| The client that other projects install: `npm install <public link>/halley-sdk.tgz` | this computer | `packages/sdk` | `pnpm test packages/sdk` | `packages/sdk/test/pack.test.ts` |
| A small program that hears our alerts | this computer | `examples/alerts` | `pnpm test examples` | `examples/alerts/listen.test.ts` |

## The trips
| Trip | How far | Code | See it | Record |
|---|---|---|---|---|
| R01 our own lap, two pools | test network | `packages/routes` | `pnpm orbit run` | `evidence/7ea12679-2ebd-498a-b7b8-29c868fa6699` |
| R02 change money, between dollars and lumens. The test exchange offered 0.012 euros for a dollar, and Halley refused it | test network | `packages/journeys/src` | `pnpm orbit journey --route R02` | `evidence/journeys/R02` |
| R03 Soroswap and Aquarius against Stellar's exchange | test network | `packages/journeys/src` | `pnpm orbit journey --route R03` | `evidence/journeys/R03` |
| R04 lend on Blend, and take it back | test network | `packages/journeys/src` | `pnpm orbit journey --route R04` | `evidence/journeys/R04` |
| R05 to Arc and home, over Circle's bridge | test network | `packages/journeys/src` | `pnpm orbit journey --route R05` | `evidence/journeys/R05` |
| R06 programs that pay: x402, MPP and a tab | test network | `packages/metered` | `pnpm orbit journey --route R06` | `evidence/journeys/R06` |
| R07 a private payment, and one chosen reader | test network | `packages/private` | `pnpm orbit journey --route R07` | `evidence/journeys/R07` |
| R08 a smart account, an agent's limits, a lost phone. Passkeys are software | test network | `contracts/agent-limit` | `pnpm orbit journey --route R08` | `evidence/journeys/R08` |
| R09 a restricted asset. The real funds are only read | test network | `packages/journeys/src` | `pnpm orbit journey --route R09` | `evidence/journeys/R09` |
| R10 the Full Orbit: one dollar through four apps, eight trials beside it | test network | `packages/full-orbit` | `pnpm orbit full` | `evidence/orbits/84cb8513-02fb-4ffa-9d6f-6151034ec746` |
| The same by itself, once an hour | test network | `apps/api/src/long-way.ts` | `pnpm orbit operations` | `docs/evidence-register.md` |

## Who we depend on
| Who | How far | Code | See it | Record |
|---|---|---|---|---|
| Stellar's test servers, and a second provider | test network | `packages/stellar` | `pnpm run doctor` | `docs/trouble.json` |
| Three providers of the real network | real network, watched | `packages/mirror` | `pnpm orbit mirror` | `config/mainnet/watch.json` |
| Aquarius. The guard refused its bad price, and traded at its good one | test network | `contracts/aquarius-venue` | `node apps/cli/src/aquarius.ts --verify` | `evidence/swaps/aquarius.json` |
| Soroswap | test network | `contracts/soroswap-venue` | `pnpm orbit journey --route R03` | `evidence/journeys/R03` |
| Blend | test network | `packages/journeys/src` | `pnpm orbit journey --route R04` | `evidence/journeys/R04` |
| Circle's bridge, and Arc | test network | `packages/journeys/src` | `pnpm orbit crossings` | `evidence/journeys/R05` |
| x402's public service | test network | `packages/journeys/src` | `pnpm orbit journey --route R06` | `evidence/journeys/R06` |
| OpenZeppelin's private token, a preview | test network | `packages/private` | `pnpm orbit journey --route R07` | `evidence/journeys/R07` |
| Prices from Reflector, RedStone, Kraken, Bitstamp and Coinbase | real network, watched | `packages/mirror/src/prices.ts` | `pnpm orbit mirror` | `evidence/mainnet/2026-12-23-first-look.json` |
| Chainlink. Read, and left out when its price is over an hour old | real network, watched | `packages/mirror/src/prices.ts` | `pnpm orbit mirror` | `evidence/mainnet/2026-12-23-first-look.json` |
| Stellar's archive of old ledgers | this computer | `packages/history/src/archive.ts` | `pnpm orbit history verify --dataset february` | `datasets/february.json` |

## Where it runs
| Where | How far | Code | See it | Record |
|---|---|---|---|---|
| Your computer, with the test network | test network | `apps/api` | `pnpm demo` | `docs/visits.json` |
| Without internet | this computer | `apps/cli/src/offline.ts` | `pnpm demo:offline` | `docs/checks.md` |
| Mistakes planted in our own code, to test our tests | this computer | `apps/cli/src/mistakes.ts` | `pnpm check:mistakes` | `docs/planted-mistakes.md` |
| A real dollar's lap, up to the signature | real network, worked out | `packages/canary` | `pnpm orbit mainnet rehearse --no-broadcast` | `evidence/real-money/2026-12-24-rehearsal.json` |
| The same code, flown with test money | test network | `packages/canary` | `pnpm orbit mainnet rehearse --testnet` | `evidence/real-money/2026-12-24-testnet.json` |
| A public server, [open to anyone](https://gethalley.up.railway.app) | test network | `Dockerfile` | `pnpm orbit operations --server https://gethalley.up.railway.app` | `config/testnet/public.json` |
| The same server for a full day, untouched | test network | `apps/api/src/operations.ts` | `node exam.mjs --laps` | `docs/first-public-day.md` |
| On a small disk: old details are let go, old receipts are packed | this computer | `packages/db/src/tidy.ts` | `node apps/cli/src/month-drill.ts` | `docs/evidence-register.md` |
