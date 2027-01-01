# Commands and layout

## Commands
A command that needs a running server asks the one on this computer. Add `--server <address>` for another one. Ours is `https://gethalley.up.railway.app`.

| Command | What it does |
|---|---|
| `pnpm demo` | Checks this computer, starts Halley and opens it in your browser |
| `pnpm demo:offline` | What can be seen without internet. It blocks its own internet, so nothing can slip through |
| `pnpm run doctor` | Can this computer run Halley? Changes nothing. (`pnpm doctor` alone is a command of pnpm's own) |
| `pnpm testnet:verify [--built]` | Compare the original and public testnet deployments against the saved code. `--built` checks a fresh build against the saved files offline |
| `pnpm release:check` | Do the guides match the program? Every link, path and command in them, and that real money is off |
| `pnpm lint`, `pnpm lint:contracts`, `pnpm format` | Style and common mistakes, for the program and for the contracts. `format` fixes the style |
| `node apps/cli/src/fresh.ts` | Tries a copy that was never started: its first start, two visitors, a receipt, a broken pool, a real app and every page |
| `pnpm check [--out docs/checks.md] [--quick]` | Everything we claim, checked by one command: types, tests, contract tests, secrets, library flaws and every receipt. Needs no server or key. Without Rust the contract tests are left out, and it says so |
| `pnpm check:access [--only /fly] [--sabotage]` | Every page, also those of a finished trip, trial, secret round and plan, both colours, phone and desktop, in a real browser: accessibility rules, the Tab key, 320 wide. `--sabotage` puts faults in, to show that it finds them. Needs a running server and Chrome or Edge |
| `pnpm check:visits [--visits 20] [--look] [--out file.json]` | Strangers with an empty browser, from the first look to the receipt of a dollar of their own, timed. Fails if the front page does not come to life in every visit, or if it fetches more than 200 KB. `--look` leaves after that and sends nothing. Needs a running server and Chrome or Edge |
| `pnpm check:secrets` | Looks for keys and passwords in every version of every file ever committed |
| `pnpm check:mistakes [--only contracts,canary] [--part 2/8] [--show 123] [--out file.md]` | Would our tests notice a mistake? Plants one small mistake at a time in a throw-away copy of our code and says which test catches it. With `--part` it tries only some of them, and the table says so. `--join folder` puts the `.json` files of several runs into one table. Needs no key and no internet, but Rust for the contracts. All of it takes the better part of an hour. The result is in [planted-mistakes.md](planted-mistakes.md) |
| `pnpm test` | Money, records and receipt tests |
| `pnpm typecheck` | Strict type check |
| `node packages/sdk/pack.ts <folder>` | Packs our client as `halley-sdk.tgz`, which other projects install. `pnpm build` does it too, and the server hands it out at `/halley-sdk.tgz` |
| `pnpm build` | Builds the website only. A running server shows it at once |
| `pnpm --filter @orbit/web dev` | The website with instant reload, on port 5173. Needs a running server |
| `pnpm test:contracts` | Contract tests |
| `pnpm contracts:build` | Builds the deployable contracts |
| `pnpm testnet:deploy` | Puts newly built contracts on the test network. Safe to rerun: it redoes only what changed |
| `pnpm start` | Builds the website, then runs it with the API and the worker on port 8787, with a public lap every 5 minutes and a Full Orbit every hour. A new copy first makes its own test pools and writes their addresses to `.data/lab.json`. Settings: see `.env.example` |
| `pnpm orbit run` | One lap through the running server, as a visitor would do it |
| `pnpm orbit verify --bundle evidence/<run>` | Checks a receipt against Horizon |
| `pnpm orbit mirror [--route R02] [--json]` | One look at the real network. Needs no server or key, and sends nothing |
| `pnpm orbit capacity --from USDC --to EURC [--amount 2500] [--receive 1000]` | How much can safely go on the real network. Sends nothing. `--lab` asks our test pools, `--scenario depth-v1` needs no network |
| `node examples/payout/pay.ts --amount 1000 [--from USDC --to EURC] [--maxLoss 0.5] [--server URL]` | May this much go now, on the real network? Sends nothing. Exit code 0 is yes, 2 is no |
| `node apps/cli/src/depth-drill.ts` | Proves our fixed test numbers with test trades on fresh pools. Stop the server first |
| `pnpm orbit mainnet rehearse --no-broadcast [--route C01] [--account G...] [--out file.json]` | One real dollar's lap at real prices, up to the moment of signing. Writes a report for whoever has to approve it. Sends nothing, and needs no key |
| `pnpm orbit mainnet rehearse --testnet [--out file.json]` | The same code flies for real with test money, and is attacked on the way. Makes its own throwaway accounts |
| `pnpm orbit mainnet verify --bundle <file>` | Checks either report against public records |
| `pnpm orbit mainnet status`, `pnpm orbit mainnet stop` | Whether real money is off, and a stop that needs a person to lift it |
| `pnpm orbit replay --dataset february [--speed 60] [--delay 5] [--json]` | Plays an incident back and says what each rule would have said. Needs no network |
| `pnpm orbit history verify --dataset february [--sample 4]` | Checks a record against the original ledgers and Stellar's own API |
| `pnpm orbit history fetch --dataset february` | Builds a record again from the original ledgers. About 70 to 170 MB each |
| `node apps/cli/src/incident-drill.ts` | Puts moments from both incidents in front of our contracts with test money. Stop the server first |
| `pnpm orbit experiment --scenario poor-execution` | Breaks something on purpose, on test contracts made just for it. `real-swap` runs the swap of 24 December again. Leave out the name to see all 13. Needs a running server |
| `pnpm orbit swaps [--json]` | The real swaps of the last seven days on Soroswap and Aquarius, and which lost at least 0.5% and ten cents. Needs no server or key, sends nothing, and takes a few minutes |
| `pnpm orbit swaps <account or transaction> [--json]` | What one account's own swaps lost: at exchanges and inside payments, in up to 90 days or its last 1,000 operations. Needs no server or key, sends nothing |
| `node apps/cli/src/thirty.ts --verify` | Asks Stellar again about thirty real swaps that we ran again with a fair least, by today's rule and by the first one: how each ended, how much arrived, and who cancelled it and why. Leave out `--verify` to run those that are missing. Needs no server |
| `node apps/cli/src/euros.ts --verify` | The same for 11 of the 15 swaps from dollars to euros of one week, and whether our price was on Stellar before the one that lost |
| `node apps/cli/src/after.ts` | Asks Stellar what six refused amounts would have brought soon after, on its own exchange |
| `node apps/cli/src/two-prices.ts` | Works through 9,291 real swaps and counts what each price rule would have refused, and who lost where. Needs no server or internet |
| `pnpm orbit marks --server <address>` | Checks our newest marks on Stellar itself: was our price there before the swap, was it still good, and did the swap pay that much? |
| `pnpm orbit swaps verify` | Looks up our record of the swap of 24 December on Stellar, and works the loss out again |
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
| `pnpm orbit laps [--own] [--json] [--out file.json]` | Counts our public dollars again from Stellar's own record: how many left, how many came home, and every one that did not, with its transaction and account. Needs no server or key, and does not ask ours. Reaches back about 7 days, and takes a minute or two. `--own` counts the contracts of this copy |
| `pnpm orbit operations [--hours 24] [--since <time>] [--out file.md]` | How the laps have been running: due, home, failed and why, times, costs, alerts. Up to 60 days back. Failures are never left out. Needs a running server |
| `pnpm orbit backup` | Copies the database. The server does this by itself every 6 hours, into `.data/backups`. Stop the server first |
| `pnpm orbit restore [--file .data/backups/<name>]` | Goes back to a copy. What was there is kept, and dollars that left for another network since then are put back in. Stop the server first, and run `reconcile` after |
| `pnpm orbit reconcile` | Looks up anything a crash left unfinished, and delivers any dollar still between networks. Starts nothing new. Stop the server first |
| `pnpm orbit resume` | Lets laps leave again after money did not add up. Find out why first, and stop the server |
| `node apps/cli/src/trouble-drill.ts [--kills 6] [--cuts 20,90]` | Kills the server at random moments and cuts its internet while dollars travel. Then holds our books against Stellar's. It starts its own server, so run it in a copy of this folder |
| `node apps/cli/src/load-drill.ts --server http://127.0.0.1:8799 [--viewers 200] [--laps 30]` | Many visitors at once, on a server on this computer only |
| `node apps/cli/src/month-drill.ts [--days 30] [--disk 434] [--visitors 100] [--no-clean-up]` | A month of laps, Full Orbits and visitors in under an hour. Does a small disk fill up? Copies real records into a database of its own, and needs no network |
| `node apps/cli/src/break-drill.ts` | Breaks a pool, checks Halley names it, then repairs it. Needs a running server |
| `node apps/cli/src/keep-words.ts` | Keeps what our contracts answered in older receipts, before Stellar's servers forget it. Newer receipts hold it themselves |

If you look for something under its usual name:

| Usual name | Here |
|---|---|
| Database migration | Nothing to run. It happens when the server starts |
| Provisioning | The first start does it. `pnpm testnet:deploy` renews the shared addresses, and needs their keys |
| Integration tests | `pnpm test apps/api packages/routes packages/journeys` |
| End-to-end tests | `pnpm check:visits` and `pnpm check:access`, in a real browser |
| Containment tests | `pnpm test packages/mirror packages/canary packages/lab` |

For an outside watchdog, `GET /v1/ready` answers 200, or 503 with the reasons.

`GET /v1/mirror/looks/{digest}` gives one look at the real network. It is whole for a day, and for good when an incident points to it. `whole: false` means that its details were let go.

Needs Node 22.18 or newer and pnpm 10. Changing the contracts also needs Rust 1.99.1 and Stellar CLI 30 or newer: the SDK refuses to build without it. No database or Docker is needed: the database is inside the program, and updates itself when it starts.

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
| `packages/canary` | The real-money lap: rules, gate, books and a signer that refuses the real network. No network of its own. See [Real money](real-money.md) |
| `config/mainnet/real-money.json` | The rules for real money. Off, with every limit at zero |
| `config/mainnet/watch.json` | What is watched, code fingerprints and limits |
| `packages/market` | Follows an amount through a trip and searches for where it stops being safe. No network, no keys |
| `packages/history` | Reads old ledgers, replays them on their own clock and judges the rules. No keys |
| `datasets` | The five records it plays: three incidents and two ordinary periods |
| `packages/routes` | The lap itself, and the limits of our test pools |
| `packages/journeys` | The trips through real apps, the shop that programs pay, and the checker for both |
| `packages/private` | OpenZeppelin's private token, kept apart |
| `packages/metered` | Stellar's MPP payment library, kept apart |
| `examples/payout` | How another program asks Halley before it pays |
| `examples/alerts` | A small program that hears our alerts and checks who signed them. Run: `KEY=<evidenceKey from /v1/addresses> node examples/alerts/listen.ts` |
| `contracts/soroswap-venue` | Lets the guard trade on Soroswap, and nowhere else |
| `contracts/aquarius-venue` | The same for Aquarius. It stops when the code that all Aquarius pools share is changed |
| `contracts/agent-limit` | A spending rule for a smart account: one shop, so much at once, so much in all |
| `config/mainnet/coins.json` | The real coins and funds we look at, and how we know who issued them |
| `packages/lab` | The Failure Lab: 12 faults and one real swap, each with a control, a careless trader and Halley |
| `packages/full-orbit` | What a Full Orbit is made of, its report and its checker |
| `packages/alerts` | What counts as a problem, and signed messages that never go to private addresses |
| `packages/evidence` | Seals and checks receipts |
| `packages/sdk` | Client for the API |
| `packages/keys` | Makes and loads the test keys |
| `packages/setup` | Makes the lab on the test network, and tells a copy's own addresses and receipts from ours |
| `apps/web` | The website: Vite and React, built to plain files that `apps/api` serves |
| `apps/web/src/parts/Ring.tsx` | The ring that shows where the dollar is, or where it stopped |
| `apps/addon` | The browser add-on. `node apps/addon/build.ts` builds it into `apps/addon/dist` |
| `apps/api` | The web API and the worker, in one process |
| `apps/cli` | The commands above |
| `apps/web/check` | The checks that use a real browser |
| `config/testnet/manifest.json` | The addresses of the contracts that this repository's own receipts name |
| `config/testnet/public.json` | The addresses and the key of our public copy, so that every other copy knows its receipts |
| `config/testnet/code` | The exact contract code that is on the test network, for a new copy to put back after Stellar wipes it |
