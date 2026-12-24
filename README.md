# Halley

**One dollar, in permanent orbit around Stellar. If it stops, you know exactly where.**

Halley sends a dollar through exchanges on Stellar and expects it back. Every lap leaves receipts anyone can check. A guard contract refuses unsafe trades, and other contracts can refuse to trade when the dollar did not come home.

## Status: early build. Laps use test money only
| Works today | Not built yet |
|---|---|
| A dollar goes round and comes home, about 23 seconds a lap | A web page and a public link |
| Laps run by themselves on a schedule | |
| When we broke a pool in secret, Halley named the right one 13 seconds later | |
| A Full Orbit: one test dollar through four real apps in turn, with eight more trials beside it, in about five minutes and under one receipt | |
| Bring your own amount: see what each place offers, watch the guard refuse the bad ones, approve one, and get a receipt | |
| Signed alerts to your own web address when something stops, and when it is over | |
| Eight trips through real apps, with test money: Soroswap, Blend, Circle's bridge to Arc and back, x402, MPP, OpenZeppelin's private token and smart accounts, and Stellar's own exchange | |
| Another contract reads the result, and refused to trade while the dollar was stuck | |
| Receipts checked against Stellar's own records | |
| Watches the real Stellar network and works out what would happen to a real dollar, sending nothing | |
| Finds how much can safely go each way, and which stop is the limit | |
| Replays the February and August 2026 incidents from the original ledgers, second by second | |
| A Failure Lab: 12 things broken on purpose, with and without Halley | |

**What is simulated:** in the laps and the Failure Lab, the dollar (ODUSD), the euro (ODEUR), the exchanges, price feeds, vault, bridge and shop are ours. The trips use the real apps' own test-network contracts and Circle's test USDC. In those, the buyer and the shop are both us, and the passkeys are made in software. For your own amount, real offers are copied onto our test pools. Nothing here has real value.

## The trips through real apps
| Trip | What happens | Real apps |
|---|---|---|
| R02 | Change a dollar and change it back. Look at the real dollar coins, and their fakes | Stellar's own exchange, Circle USDC |
| R03 | Ask two places for a price. Our guard refuses the bad one | Soroswap, Stellar's own exchange |
| R04 | Lend, and take it all back | Blend |
| R05 | Leave for another network and come home | Circle CCTP, Arc |
| R06 | A program buys a report and live readings. It cannot underpay, or be charged twice | x402, MPP, Stellar's payment channel |
| R07 | Pay someone without showing how much, then show one chosen reader | OpenZeppelin's private token (a preview) |
| R08 | An agent gets a spending limit, and a lost phone is replaced | OpenZeppelin smart accounts, smart-account-kit |
| R09 | Who may hold a restricted asset, and who can get out | Stellar's asset controls. Ondo, Etherfuse and Franklin Templeton funds, read-only |

## See it for yourself
Needs Node 22.18 or newer and pnpm 10.

```sh
pnpm install          # compiles one library, which is published as source only. See pnpm-workspace.yaml
pnpm orbit mirror     # what would happen to a real dollar right now. Sends nothing
pnpm orbit capacity --from USDC --to EURC --amount 2500     # how much could safely go right now. Sends nothing
pnpm orbit replay --dataset february     # a real incident, and what each safety rule would have said. Needs no network
pnpm orbit history verify --dataset february     # checks our record of it against Stellar's own ledgers
pnpm orbit experiment verify --bundle evidence/experiments/poor-execution     # an exchange that paid short, looked up on Stellar
pnpm orbit journey verify --bundle evidence/journeys/R05     # a dollar that went to Arc and back, looked up on both networks
pnpm orbit full verify --bundle evidence/orbits/84cb8513-02fb-4ffa-9d6f-6151034ec746     # a whole Full Orbit, added up again and looked up
pnpm orbit verify --bundle evidence/7ea12679-2ebd-498a-b7b8-29c868fa6699
```

The last command checks our first lap against Stellar's public records. You can also [open its first trade in an explorer](https://stellar.expert/explorer/testnet/tx/f29dcad7c794244e1ffea22a44c25a9b6fdb1e32fdf25a4da4fe5ae85dafcc14).

To run your own lap, deploy your own copy first. That needs Rust 1.99.1 and Stellar CLI 30 or newer.

```sh
pnpm contracts:build
pnpm testnet:deploy
pnpm start          # the server, with a public lap every 5 minutes
pnpm orbit run      # in a second terminal: one lap, watched live
pnpm orbit experiment --scenario poor-execution     # break something on purpose
pnpm orbit journey --route R03     # one trip through a real app
pnpm orbit full     # the Full Orbit
pnpm orbit plan --from USDC --to XLM --amount 100     # your own amount, at today's real offers, with test money
```

The API describes itself at `/v1/openapi.json`.

## More
- [What has been proven, and its limits](docs/evidence-register.md)
- [Contract addresses](config/testnet/manifest.json)
- [Commands and layout](docs/commands.md)
