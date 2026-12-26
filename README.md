# Halley

**One dollar, in permanent orbit around Stellar. If it stops, you know exactly where.**

For whoever is on call when a company sends USDC over Stellar and turns it into another coin on the way: wallets, payout services, treasuries. Before you send, ask whether a dollar just made that trip and came home. A contract can ask the same question, and refuse.

**[Open it](https://orbitapi-production-374bf4ee.up.railway.app)** (no wallet, no account, test money only) · **[Break it in secret](https://orbitapi-production-374bf4ee.up.railway.app/break)** · **[Run the exam](#check-us-in-60-seconds)**

![Two rings. The whole one: one dollar, in permanent orbit around Stellar. The broken one, with its gold dot stopped at a red gap: Pool C pays 10% less than it says](docs/pictures/ring.png)

## Check us in 60 seconds
One file, no installation, only Node 22 or newer. It does not use our code, and it asks Stellar, not us, whether we were right.

```sh
curl -O https://orbitapi-production-374bf4ee.up.railway.app/exam.mjs     # or use the one in this repository

node exam.mjs            # takes a private copy of the route, breaks one of 12 things in it, or nothing, tells nobody, and marks our answer
node exam.mjs --laps     # counts every lap of the last 24 hours from Stellar's own records
```

In the first one, **your computer makes the key**, and Stellar shows that nobody else can change that copy. The size of the break is a random number that only you know. Our dollar flies on, is refused, and Halley has to name the place, the kind of fault and the size. It writes a fingerprint of its answer on Stellar before it reads what you did. If it is wrong, the exam says so and ends with 1, and the miss stays on [the public score](https://orbitapi-production-374bf4ee.up.railway.app/break#score).

One break we announce we will miss: a pool that pays 0.3% less. People accept half a percent, and so does Halley.

[65 breaks, with the list sealed beforehand](evidence/exam/README.md), against the public copy: **56 right, 0 wrong, 9 not finished** because the line or our server gave no answer. Mark them again without our server: `node exam.mjs --recheck evidence/exam/announced-65.json`.

## Four questions
| | Answer | See for yourself |
|---|---|---|
| **Does it work?** | A dollar leaves every 5 minutes, by itself, and has to come home. Once an hour another goes the long way: Stellar's exchange, Soroswap, Blend, then over Circle's bridge to Arc and back. In [its first full day that nobody touched](docs/first-public-day.md), 288 of 288 laps and 23 of 23 long trips came home | `node exam.mjs --laps` |
| **Is it new?** | A status page asks if a server is up. A price feed says what a dollar should be worth. Neither knows if you can get it back. Halley sends one, and writes the answer on Stellar, where other contracts read it | [Our treasury refuses to trade while the dollar is stuck](https://stellar.expert/explorer/testnet/tx/e55ffda3733df92462fa033d94abdd0495dcb80eed9c6a27e11259a6d5f1053b) |
| **Who would use it?** | Anyone who pays out through a pool they do not control. No outside team has tried it yet | [May 1,000 USDC go out as EURC now?](https://orbitapi-production-374bf4ee.up.railway.app/v1/send?from=USDC&to=EURC&amount=1000) Or [ask about your own amount](https://orbitapi-production-374bf4ee.up.railway.app/size) |
| **Can you build on it?** | One call from a contract, one request from a program. Every claim has a test | [What was checked, claim by claim](docs/checks.md) |

## Why a price is not enough
On 22 February 2026 a nearly empty market on Stellar set a false price, and three loans were paid out against it: 1,014,197 USDC and 61,249,278 XLM. We [replayed the original ledgers](docs/evidence-register.md#replaying-the-2026-incidents-23-dec-2026), second by second. The usual price check said "fine" before all three loans. "Would a dollar come home?" said "stop" before all three, even for someone who only looked every 5 minutes. Halley did not exist then, so this is a replay, not a rescue.

It does not help everywhere:

| Incident | What Halley's rules would have said | So |
|---|---|---|
| 22 February 2026, a false price | "Stop" before all three loans | Prevented, if the lender had asked |
| August 2026, a pool emptied | Nothing before the first loss | Not helped |
| 6 December 2026, [six pools emptied one after another](docs/evidence-register.md#replaying-6-december-2026-26-dec-2026) | Too late for the first. A watch that looks once a minute would have started its second bad look 2 min 41 s before the second pool was emptied. Stopping the other pools too is a rule we made afterwards | Smaller, if the pools' owner had listened. Halley did not watch these pools |

Each one can be played back from Stellar's own ledgers: `pnpm orbit replay --dataset december`.

## What a program gets
Before it pays, it asks one link: [`/v1/send?from=USDC&to=EURC&amount=1000`](https://orbitapi-production-374bf4ee.up.railway.app/v1/send?from=USDC&to=EURC&amount=1000). The answer is about the real network: `go`, `wait` or `cannot tell`, with the place, the path and the least to accept. A go holds for one minute. It is a quote, not a promise, and nothing is sent.

Silence, an old answer or one that makes no sense is a no. [This is a small payout program that does it](examples/payout/ask.ts), and [another that hears our alerts](examples/alerts/listen.ts) and checks who signed them.

## What a contract gets
```rust
let lap = registry.latest(&symbol_short!("OUT")).ok_or(Reason::NoObservation)?;
if env.ledger().sequence() > lap.expires_ledger { return Err(Reason::StaleObservation); }    // nobody has looked lately
if lap.health != Health::Returned { return Err(Reason::RouteUnhealthy); }                    // the dollar did not come home
```

No answer, or an old one, is a no. [This is how our treasury does it](contracts/orbit-consumer/src/lib.rs).

A second contract, the guard, does the trade itself: it checks two prices, the amount, the budget, the pool's code and the age of the request, makes the swap, and **counts what arrived**. If a coin is missing, Stellar undoes the whole trade. A dry run cannot do that. It is a forecast from one server about the last ledger, and it is over before your payment is.

```mermaid
flowchart LR
  T[Halley's dollar] --> G{Guard}
  G -->|rules hold| A[Pool A] --> C[Pool C] --> H[Home]
  G -->|refused, with a reason| S[Stopped]
  H --> R[(Lap record on Stellar)]
  S --> R
  R --> Y[Your contract asks first]
  R --> W[Your server gets a signed alert]
```

## Contracts
On Stellar's test network. The code on Stellar is the code in this repository: `pnpm testnet:verify` compares them.

| Contract | What it does | Public copy |
|---|---|---|
| [Lap record](contracts/orbit-registry) | Keeps whether the dollar came home. Two of three reporters must agree | [`CAH3…J2XZ`](https://stellar.expert/explorer/testnet/contract/CAH36YX7YUUX65Z5AZWSFKBWMPCJNWV4Z5LHHDF76MV4XEF32JZCJ2XZ) |
| [Guard](contracts/orbit-guard) | Trades by the rules, or refuses and says why | [`CAIX…VSFR`](https://stellar.expert/explorer/testnet/contract/CAIXO46UAD7XDXXW3LUJRQD2Y6RGKFCLK53YDML4CK6A4L3HIXNSVSFR) |
| [Rules](contracts/orbit-policy) | The limits. Every change is a new version | [`CD35…2L25`](https://stellar.expert/explorer/testnet/contract/CD35BZTC5TR6KKD5Y3MGWVAENGWXPUQBA4SO6UYQXYOBLVAPYRD22L25) |
| [Treasury](contracts/orbit-consumer) | An example of a contract that asks the record first | [`CAFJ…O5KL`](https://stellar.expert/explorer/testnet/contract/CAFJCELYVQZJTTGHOMJDI3OYPV3ISSPXOZXRXQIAOFBMA2F5OXSLO5KL) |
| [Soroswap adapter](contracts/soroswap-venue) | Lets the guard trade on Soroswap | [`CDUN…RRKB`](https://stellar.expert/explorer/testnet/contract/CDUNB37M5BRCPVIIHQDPK22ZNOLXWOD7E5RYD6TRWLY4Q5WYAFR6RRKB) |
| [Agent's limit](contracts/agent-limit) | A daily spending limit for a program with a smart account | [`CC54…EONG`](https://stellar.expert/explorer/testnet/contract/CC54SNEHMV34MHDLQEYVHJN57RJOO3XNU5VZVGIYIMQNZUYTN6U5EONG) |

## Transactions worth opening
A refusal by our guard is a normal transaction that moved nothing. A trade that Stellar had to undo shows as failed. Both are what should happen.

| What happened | On Stellar |
|---|---|
| Our first dollar went out, and came home | [out](https://stellar.expert/explorer/testnet/tx/f29dcad7c794244e1ffea22a44c25a9b6fdb1e32fdf25a4da4fe5ae85dafcc14), [home](https://stellar.expert/explorer/testnet/tx/769d7515241e900ff23cd6fdc2888ed5e7ba82591ee16eb6fb7c50c1906a1363) |
| 10,000 on the same route was refused: it would lose too much | [refused](https://stellar.expert/explorer/testnet/tx/e1e49f012b2e362a4999aa82e60b6b12f87359e1460976f801214d579a0092b5) |
| A pool promised 99.60 and paid 89.64. The guard had the same trade undone | [without](https://stellar.expert/explorer/testnet/tx/fd1acbb77bdf679e764b6152b8be811cab364da37dc89f45641db82543f34f5d), [with the guard](https://stellar.expert/explorer/testnet/tx/1814668aac38245d86ec1b6116b982344f70d0c8a2a6c04b97a4a9af56d7b8cb) |
| The February market, built again: 1 dollar came back as 0.0093. The guard refused it | [without](https://stellar.expert/explorer/testnet/tx/ecc2f6af4e2d464c28a113c44c3ba8a4b9f5cb8cf3ff6dc0c3594776e3363770), [with the guard](https://stellar.expert/explorer/testnet/tx/1dc9ef262f03917eca78ed1c07001f7892528b0079cb1cc43b5021caf54ecfa5) |
| Soroswap's test pool offered a bad price, and later a good one | [refused](https://stellar.expert/explorer/testnet/tx/c30c0464e8581bd0c1cd7116983e9cb6e84dec659204ba522a04d76d570bcea0), [taken](https://stellar.expert/explorer/testnet/tx/0e28d6eca5150269b6bdf53010b8331816b0c6c3961019ca2d267848e3bd3f55) |
| Lent on Blend, and taken back | [lent](https://stellar.expert/explorer/testnet/tx/dda96d50bc3c3c954c7f5bd1676b8999cd1d26eeb2dfa49b0c806a17465d4123), [back](https://stellar.expert/explorer/testnet/tx/0b6c28510905c16caf2b8b0b4aa72fad550192440cd8177cb9033124c90ba178) |
| Over Circle's bridge to Arc, and home | [left](https://stellar.expert/explorer/testnet/tx/e2b2273706a93792428ede8accc5664a24c2bd0e4553e3e2d65ba579b073ecac), [home](https://stellar.expert/explorer/testnet/tx/6636a163b66dea2ab4cfcd1ff4b5081cb6df4bcba016c43e41a36c6ad05baa19) |
| A program paid for a report with x402 | [paid](https://stellar.expert/explorer/testnet/tx/772948faffb073196e848ee8a318552ac8eaaed9cafab23bb42ea896a199267a) |
| A private payment's proof, used a second time | [refused](https://stellar.expert/explorer/testnet/tx/6128d3d85559fd7b2f798590e8ab4568b5810fb21e4b52848e4ab54f2f391434) |

## How to run
Needs Node 22.18 or newer and pnpm 10 (`corepack enable` gives you pnpm). No Rust, no wallet, no key, no settings.

```sh
pnpm install     # compiles one library, which is published as source only
pnpm demo        # checks this computer, starts Halley and opens http://127.0.0.1:8787
```

The first start takes a minute or two longer. Our keys are not in the code, so your copy makes its own test accounts and pools with free test money. After that it flies by itself, like the public one. `node exam.mjs --server http://127.0.0.1:8787` examines yours.

```sh
pnpm check                                    # every test, every claim, every receipt. --quick leaves out the internet
pnpm check:mistakes                           # plants small mistakes in a copy of our code: do our tests notice?
pnpm demo:offline                             # what can be shown without internet
pnpm orbit replay --dataset february          # the February incident, second by second
pnpm orbit mirror                             # what would happen to a real dollar right now. Sends nothing
node examples/payout/pay.ts --amount 2500     # should 2,500 USDC go out as EURC now? Sends nothing
```

To change the contracts you need Rust 1.99.1 and Stellar CLI 30: `pnpm test:contracts`, `pnpm contracts:build`, `pnpm testnet:deploy`. [All commands](docs/commands.md).

## What is ours, what is real, what is missing
- **Test money only.** This version cannot send real money. It watches the real network and works out what would happen there, and says so each time.
- **Ours:** in the laps and the secret breaks, the dollar, the euro, the pools and the prices are test contracts of ours, so that they can be broken. The three reporters are ours too, so together they are one party.
- **Real:** in the longer trips, the test-network contracts of Soroswap, Blend, Circle, x402, OpenZeppelin and Stellar's exchange. [All eight trips](docs/what-works.md#the-trips).
- **You cannot prove that we never peeked** at a secret break, since a ledger is public. You can see the order of events, and you can try the 0.3% that a peeking program would not miss.
- **When Halley is down, it says nothing**, and "nothing" must not be read as "fine". The contract's answer carries the ledger it was measured in, so an old one shows. A server whose laps stop ends itself, so that its host starts it again.
- **We lost one visitor's test dollar**, on 25 December, when our own update cut its lap short: [`7de8…99ba`](https://stellar.expert/explorer/testnet/tx/7de80d01c8e6371eab81ea39b346d50013c503ac5222fa8fc8b55f964e6999ba). It stays lost. Since then a dollar that is away when Halley stops is fetched home at the next start. Count them without asking us: `pnpm orbit laps` found 535 that left and 534 that came home.
- **Missing:** outside users, an audit, a long record, and a second party among the reporters.

[What works, piece by piece](docs/what-works.md) · [What was proven, and its limits](docs/evidence-register.md) · [The demo, in three minutes](docs/demo.md) · [Running Halley for others](docs/running-halley.md) · [This release](docs/release.md)

[MIT licence](LICENSE).
