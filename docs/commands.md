# Commands and layout

## Commands
| Command | What it does |
|---|---|
| `pnpm test` | Money, records and receipt tests |
| `pnpm typecheck` | Strict type check |
| `pnpm build` | Builds the website only. A running server shows it at once |
| `pnpm --filter @orbit/web dev` | The website with instant reload, on port 5173. Needs a running server |
| `pnpm test:contracts` | Contract tests |
| `pnpm contracts:build` | Builds the deployable contracts |
| `pnpm testnet:deploy` | Puts newly built contracts on the test network. Safe to rerun: it redoes only what changed |
| `pnpm start` | Builds the website, then runs it with the API and the worker on port 8787, with a public lap every 5 minutes. A new copy first makes its own test pools and writes their addresses to `.data/lab.json`. Settings: `PORT`, `HOST`, `LAP_EVERY_MINUTES` (0 turns it off), `READY_ACCOUNTS`, `TRUST_PROXY`, `WATCH_EVERY_SECONDS` (0 turns the watcher off), `LOCAL_ALERTS` (1 lets alerts go to this same computer. Never set it on a public server) |
| `pnpm orbit run` | One lap through the running server, as a visitor would do it |
| `pnpm orbit verify --bundle evidence/<run>` | Checks a receipt against Horizon |
| `pnpm orbit mirror [--route R02] [--json]` | One look at the real network. Needs no server or key, and sends nothing |
| `pnpm orbit capacity --from USDC --to EURC [--amount 2500] [--receive 1000]` | How much can safely go on the real network. Sends nothing. `--lab` asks our test pools, `--scenario depth-v1` needs no network |
| `node apps/cli/src/depth-drill.ts` | Proves our fixed test numbers with test trades on fresh pools. Stop the server first |
| `pnpm orbit replay --dataset february [--speed 60] [--delay 5] [--json]` | Plays an incident back and says what each rule would have said. Needs no network |
| `pnpm orbit history verify --dataset february [--sample 4]` | Checks a record against the original ledgers and Stellar's own API |
| `pnpm orbit history fetch --dataset february` | Builds a record again from the original ledgers. About 70 to 170 MB each |
| `node apps/cli/src/incident-drill.ts` | Puts moments from both incidents in front of our contracts with test money. Stop the server first |
| `pnpm orbit experiment --scenario poor-execution` | Breaks something on purpose, on test contracts made just for it. Leave out the name to see all 12. Needs a running server |
| `pnpm orbit experiment verify --bundle evidence/experiments/<name>` | Looks up a finished experiment on Stellar. Needs no server |
| `pnpm orbit journey --route R05` | One trip through real apps. Leave out the route to see all of them. Needs a running server |
| `pnpm orbit journey verify --bundle evidence/journeys/R05` | Looks up a finished trip on Stellar, and on Arc. Needs no server |
| `pnpm orbit full` | The Full Orbit: one test dollar through four apps in turn, and eight more trials beside it. Needs a running server |
| `pnpm orbit full verify --bundle evidence/orbits/<id>` | Adds a Full Orbit up again from its parts, and looks every part up. Needs no server |
| `pnpm orbit plan [--from USDC --to XLM --amount 100] [--lab] [--first <place>] [--place <place>] [--yes]` | Rebuilds today's offers for your amount with test money, shows what the guard says to each, and trades where you approve |
| `pnpm orbit plan --dataset february --moment empty-market` | The same choice, at the prices of a past incident |
| `pnpm orbit incidents` | What stopped, what would stop, and when we lost sight |
| `pnpm orbit listen [testnet]` | Hears signed alerts on this computer. Start the server with `LOCAL_ALERTS=1` |
| `pnpm orbit routes` | How every route has done lately |
| `pnpm orbit crossings` | Every dollar that crossed to Arc, and whether it arrived |
| `pnpm orbit reconcile` | Looks up anything a crash left unfinished, and delivers any dollar still between networks. Starts nothing new. Stop the server first |
| `node apps/cli/src/break-drill.ts` | Breaks a pool, checks Halley names it, then repairs it. Needs a running server |

Needs Node 22.18 or newer and pnpm 10. Changing the contracts also needs Rust 1.99.1 and Stellar CLI 30 or newer: the SDK refuses to build without it. No database or Docker is needed.

## Layout
| Folder | Holds |
|---|---|
| `contracts/orbit-policy` | The rules for each route |
| `contracts/orbit-guard` | Runs a trade under the rules, or refuses it |
| `contracts/orbit-registry` | The last known lap, signed by two of three reporters |
| `contracts/orbit-consumer` | A treasury that depends on the registry. Its owner can let an agent trade within limits |
| `contracts/lab-*` | Test-only exchange, price feed, vault, bridge and shop. All but the shop have fault switches |
| `packages/domain` | Exact amounts, digests and allowed state changes |
| `packages/db` | Runs, events and the double-payment guard |
| `packages/stellar` | Simulate, sign, send and settle |
| `packages/mirror` | Read-only watching of the real network: prices, paper laps, contract events |
| `config/mainnet/watch.json` | What is watched, code fingerprints and limits |
| `packages/market` | Follows an amount through a trip and searches for where it stops being safe. No network, no keys |
| `packages/history` | Reads old ledgers, replays them on their own clock and judges the rules. No keys |
| `datasets` | The four records it plays: two incidents and two ordinary periods |
| `packages/routes` | The lap itself, and the limits of our test pools |
| `packages/journeys` | The trips through real apps, the shop that programs pay, and the checker for both |
| `packages/private` | OpenZeppelin's private token, kept apart |
| `packages/metered` | Stellar's MPP payment library, kept apart |
| `contracts/soroswap-venue` | Lets the guard trade on Soroswap, and nowhere else |
| `contracts/agent-limit` | A spending rule for a smart account: one shop, so much at once, so much in all |
| `config/mainnet/coins.json` | The real coins and funds we look at, and how we know who issued them |
| `packages/lab` | The Failure Lab: 12 faults, each with a control, a careless trader and Halley |
| `packages/full-orbit` | What a Full Orbit is made of, its report and its checker |
| `packages/alerts` | What counts as a problem, and signed messages that never go to private addresses |
| `packages/evidence` | Seals and checks receipts |
| `packages/sdk` | Client for the API |
| `packages/keys` | Makes and loads the test keys |
| `packages/setup` | Makes the lab on the test network, and tells a copy's own addresses and receipts from ours |
| `apps/web` | The website: Vite, React and three.js, built to plain files that `apps/api` serves |
| `apps/web/src/sky` | The flight: the Earth, the Moon, the coin and the camera |
| `apps/api` | The web API and the worker, in one process |
| `apps/cli` | The commands above |
