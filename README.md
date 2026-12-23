# Halley

**One dollar, in permanent orbit around Stellar. If it stops, you know exactly where.**

Halley sends a dollar through exchanges on Stellar and expects it back. Every lap leaves receipts anyone can check. A guard contract refuses unsafe trades, and other contracts can refuse to trade when the dollar did not come home.

## Status: early build. Laps use test money only
| Works today | Not built yet |
|---|---|
| A dollar goes round and comes home, about 23 seconds a lap | Stops at real apps such as Soroswap and Blend |
| Laps run by themselves on a schedule | A web page and a public link |
| When we broke a pool in secret, Halley named the right one 13 seconds later | Alerts sent to people |
| Another contract reads the result, and refused to trade while the dollar was stuck | |
| Receipts checked against Stellar's own records | |
| Watches the real Stellar network and works out what would happen to a real dollar, sending nothing | |
| Finds how much can safely go each way, and which stop is the limit | |
| Replays the February and August 2026 incidents from the original ledgers, second by second | |
| A Failure Lab: 12 things broken on purpose, with and without Halley | |

**What is simulated:** the dollar (ODUSD) and the euro (ODEUR) are our own test tokens, and the exchanges, price feeds, vault, bridge and shop are ours too. Nothing here has real value.

## See it for yourself
Needs Node 22.18 or newer and pnpm 10.

```sh
pnpm install
pnpm orbit mirror     # what would happen to a real dollar right now. Sends nothing
pnpm orbit capacity --from USDC --to EURC --amount 2500     # how much could safely go right now. Sends nothing
pnpm orbit replay --dataset february     # a real incident, and what each safety rule would have said. Needs no network
pnpm orbit history verify --dataset february     # checks our record of it against Stellar's own ledgers
pnpm orbit experiment verify --bundle evidence/experiments/poor-execution     # an exchange that paid short, looked up on Stellar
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
```

The API describes itself at `/v1/openapi.json`.

## More
- [What has been proven, and its limits](docs/evidence-register.md)
- [Contract addresses](config/testnet/manifest.json)
- [Commands and layout](AGENTS.md)
- [Full specification](docs/architecture.md)
