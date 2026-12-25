# Halley

**One dollar, in permanent orbit around Stellar. If it stops, you know exactly where.**

**[See it flying now](https://orbitapi-production-374bf4ee.up.railway.app)**. No wallet and no account.

Halley sends a dollar through exchanges on Stellar and expects it back. Every lap leaves receipts anyone can check. A guard contract refuses unsafe trades, and other contracts can refuse to trade when the dollar did not come home.

![The dollar's path around the Earth, with its last lap home](docs/pictures/home.png)

## Why
On 22 February 2026, for 79 seconds, a nearly empty market on Stellar set a false price. A dollar spent there would have come home as one cent. The usual price check still said "fine", and three loans were paid out against that price. We [replayed the original ledgers](docs/evidence-register.md#replaying-the-2026-incidents-23-dec-2026): a dollar sent round every minute would have said "stop" 10 minutes and 36 seconds before the first loan. In August it would have been no help before the first loss, because nothing gave a warning.

A price tells you what a dollar should be worth. Only a round trip tells you whether you can get it back. It is for programs that move other people's money: wallets, treasuries and payout services. Before they send, they ask one question. [Here is one that does](examples/payout/ask.ts).

![Two traders meet the same broken pool. The one with Halley keeps its money](docs/pictures/break.png)

## Status: test money only
**Works today**
- A dollar goes round and comes home, usually within a minute. On our [public copy](https://orbitapi-production-374bf4ee.up.railway.app), one leaves by itself every 5 minutes
- Once an hour, one goes the long way by itself, a Full Orbit: through four real apps in turn, over to another network and back, with eight more trials beside it. About five minutes, under one receipt
- A website where you follow the dollar, send your own, break a pool and check every receipt
- When we broke a pool in secret, Halley named the right one 13 seconds later
- Bring your own amount: see what each place offers, watch the guard refuse the bad ones, approve one, and get a receipt
- Signed alerts to your own web address when something stops, and when it is over
- Eight trips through real apps, with test money: Soroswap, Blend, Circle's bridge to Arc and back, x402, MPP, OpenZeppelin's private token and smart accounts, and Stellar's own exchange
- Another contract reads the result, and refused to trade while the dollar was stuck
- Receipts checked against Stellar's own records
- Watches the real Stellar network and works out what would happen to a real dollar, sending nothing
- Finds how much can safely go each way, and which stop is the limit
- Replays the February and August 2026 incidents from the original ledgers, second by second
- A Failure Lab: 12 things broken on purpose, with and without Halley
- A lap for one real dollar, [switched off](docs/real-money.md). You can rehearse it at real prices, and the same code flies with test money

**Not built:** sending real money. This version cannot.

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
**[Open the public copy](https://orbitapi-production-374bf4ee.up.railway.app)**, and there is nothing to install. You can:

- **Follow** the dollar, send your own, or send one through real apps
- ask **how much** can safely go, up to 1,000,000, on our test pools or the real network
- **break** one of twelve things, and watch what happens with and without Halley
- replay two real **incidents**, second by second
- open any **receipt**. Your own browser checks it, and you can try to cheat

### Or start your own copy
Needs Node 22.18 or newer and pnpm 10. No Rust, no wallet and no key.

```sh
pnpm install     # compiles one library, which is published as source only. See pnpm-workspace.yaml
pnpm demo        # checks this computer, starts Halley and opens http://127.0.0.1:8787
```

`pnpm start` does the same without the check and the browser. No settings are needed. [`.env.example`](.env.example) lists the few there are, and none is a secret.

The first start takes a minute or two longer. Our keys are not in the code, so your copy makes its own test accounts and pools with free test money, from the contract code that is already on the network. You can look round meanwhile, and the page shows how far it is. After that it flies by itself, just like the public copy: a lap every 5 minutes, and a Full Orbit every hour.

## Check everything we claim
One command runs every test, looks for leaked keys and known flaws, and looks up every receipt in this repository on Stellar. It needs no server and no key. The contract tests also need Rust, and it says so when they are left out.

```sh
pnpm check     # add --quick to leave out what needs the internet
```

[Our last run](docs/checks.md), claim by claim, on a computer of GitHub's. We also [killed it, cut its internet and lost its keys](docs/evidence-register.md#trying-to-break-halley-itself-24-dec-2026) to see what happens.

## Check it without the website
These need no server. Most look things up on Stellar's public records.

```sh
pnpm orbit mirror     # what would happen to a real dollar right now. Sends nothing
pnpm orbit capacity --from USDC --to EURC --amount 2500     # how much could safely go right now. Sends nothing
pnpm orbit mainnet rehearse --no-broadcast     # a real dollar's lap, up to the moment of signing. Sends nothing
pnpm orbit replay --dataset february     # a real incident, and what each safety rule would have said. Needs no network
pnpm orbit history verify --dataset february     # checks our record of it against Stellar's own ledgers
pnpm orbit experiment verify --bundle evidence/experiments/poor-execution     # an exchange that paid short, looked up on Stellar
pnpm orbit journey verify --bundle evidence/journeys/R05     # a dollar that went to Arc and back, looked up on both networks
pnpm orbit full verify --bundle evidence/orbits/84cb8513-02fb-4ffa-9d6f-6151034ec746     # a whole Full Orbit, added up again and looked up
pnpm orbit verify --bundle evidence/7ea12679-2ebd-498a-b7b8-29c868fa6699
```

The last command checks our first lap against Stellar's public records. You can also [open its first trade in an explorer](https://stellar.expert/explorer/testnet/tx/f29dcad7c794244e1ffea22a44c25a9b6fdb1e32fdf25a4da4fe5ae85dafcc14).

Without internet, `pnpm demo:offline` shows the fixed test case, the February incident, our contracts and every saved receipt, and says what each one is. It blocks its own internet to prove it.

Do what the website does, from a terminal. This asks the public copy. With `pnpm demo` running, leave out `--server` and it asks yours:

```sh
pnpm orbit run --server https://orbitapi-production-374bf4ee.up.railway.app     # one lap of your own, watched live
```

The same goes for the rest:

```sh
pnpm orbit experiment --scenario poor-execution     # break something on purpose
pnpm orbit journey --route R03     # one trip through a real app
pnpm orbit full     # the Full Orbit
pnpm orbit plan --from USDC --to XLM --amount 100     # your own amount, at today's real offers, with test money
```

Build on it: [`examples/payout`](examples/payout/ask.ts) is a small payout program that asks Halley before it pays. It takes "cannot tell" for a no.

```sh
node examples/payout/pay.ts --amount 1000000     # looks at the real network, and sends nothing
```

The API [describes itself](https://orbitapi-production-374bf4ee.up.railway.app/v1/openapi.json), at `/v1/openapi.json`. A page on any website may read from it and ask how much can go, without a key. It cannot start anything.

To change the contracts you need Rust 1.99.1 and Stellar CLI 30 or newer. Then `pnpm contracts:build` and `pnpm testnet:deploy`. `pnpm testnet:verify` shows that the contracts on Stellar are the ones in this repository.

## More
- [What works, piece by piece](docs/what-works.md), and how far each piece was tested
- [What this release is](docs/release.md): what ran, what was only worked out, and what is missing
- [The demo, in three minutes](docs/demo.md)
- [Running Halley for others](docs/running-halley.md): hosting, and what to do when something goes wrong
- [What has been proven, and its limits](docs/evidence-register.md)
- [Real money: what is there, what stops it, and what is missing](docs/real-money.md)
- [Contract addresses](config/testnet/manifest.json)
- [Commands and layout](docs/commands.md)

[MIT licence](LICENSE). Pictures of the Earth, the Moon and the stars: NASA. Clouds: Solar System Scope, CC BY 4.0.
