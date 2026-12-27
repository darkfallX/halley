<div align="center">

# Halley

### One dollar, in permanent orbit around Stellar.<br>If it stops, you know exactly where.

For companies that hold dollars and pay out euros over Stellar.<br>**A test dollar takes the trip first, so their payment does not have to.**

[![Checks](https://github.com/darkfallX/halley/actions/workflows/checks.yml/badge.svg)](https://github.com/darkfallX/halley/actions/workflows/checks.yml)
[![Exam](https://github.com/darkfallX/halley/actions/workflows/exam.yml/badge.svg)](https://github.com/darkfallX/halley/actions/workflows/exam.yml)
[![Stellar, Protocol 30](https://img.shields.io/badge/Stellar-Protocol_30-ffb800)](#what-it-uses-of-stellar)
[![MIT](https://img.shields.io/badge/licence-MIT-0a0d14)](LICENSE)

**[Open Halley](https://orbitapi-production-374bf4ee.up.railway.app)** · **[Break it in secret](https://orbitapi-production-374bf4ee.up.railway.app/break)** · **[Judging? Start here](#judging-start-here)** · **[Walk through it](#a-walk-through-everything)** · **[Run it](#run-it-yourself)**

No wallet. No account. No key. Free test money.

<a href="https://orbitapi-production-374bf4ee.up.railway.app/#losses"><img src="https://orbitapi-production-374bf4ee.up.railway.app/v1/losses.svg" width="820" alt="A live picture: what $1,000 loses right now on each way into euros on the real Stellar network"></a>

*This picture is live. Our server draws it from its last look at the real network.*

</div>

## In plain words
You run a payout service. You hold dollars, and the person you pay wants euros. So on the way, every payment passes a money changer that is not yours. On Stellar, that is called a pool.

Ask three places for the same $1,000 and you get three answers. On 27 December the worst one cost about $112. **Nothing fails and nothing turns red.** The trade goes through, and there is just less at the end.

Halley is how you know before you pay:

1. **A test dollar goes first.** Every 5 minutes, on Stellar's test network, it turns into euros, turns back into dollars, and has to come home. On the real network Halley asks each place, once a minute, what would come back.
2. **If it stops, Halley says where.** It names the place, the reason and the missing amount, and writes that on Stellar, where nobody can change it.
3. **You ask before you pay.** One link, `may 1,000 USDC go out as EURC now?` The answer is `go`, `wait` or `cannot tell`, for the real Stellar network. A contract can ask too, and refuse to move money while the dollar is stuck.

> A price check asks what a dollar **should** be worth. Halley asks what **came back**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/break-dark.webp">
  <img src="docs/pictures/break-light.webp" width="900" alt="A visitor opens Halley, makes Pool C pay 25% less in secret, and Halley's dollar stops at a red gap in the ring. Halley says: Pool C pays 25.00% less than it says">
</picture>

*Real time, nothing cut. A visitor secretly makes Pool C pay 25% less and tells nobody. Halley's dollar flies on, does not come home, and Halley says where, what and by how much.*

### What it saw on the real network
Halley looks once a minute, with five amounts from $1 to $10,000, and sends no real money.

| When, in UTC | What would have happened |
|---|---|
| **Since 25 December, 01:54** | $1,000 and $10,000 through Soroswap's pool of dollars and euros would not get home. On 27 December the first would lose 11%, the second 56%. The pool is too small for them. Stellar's own exchange takes both and loses nothing |
| **25 December, 13:26 to 13:29** | $10 would not get home through three currencies on Stellar's exchange. Three minutes later it would again |

[Every stop, with its place, its reason and the look that shows it](https://orbitapi-production-374bf4ee.up.railway.app/incidents) · [Any amount, right now](https://orbitapi-production-374bf4ee.up.railway.app/size?from=USDC&to=EURC&amount=1000)

### What is proven
| | | See for yourself |
|---|---|---|
| **288 of 288** | dollars came home in the last day, one every 5 minutes, by themselves. The day before: 288 of 288 | `node exam.mjs --laps` counts them on Stellar, without asking us |
| **56 of 56** | answers to secret breaks were right. We announced 65 breaks beforehand, 56 ran to the end, and [every round is published](evidence/exam/README.md) | `node exam.mjs` makes a new one |
| **6 seconds** | is how long half of those answers took, from the secret change to the named fault | [The public score](https://orbitapi-production-374bf4ee.up.railway.app/break#score) |
| **3 of 3** | bad loans of 22 February 2026, over $1 million in USDC, get a "stop" beforehand when we play back Stellar's original ledgers. The usual price check says "fine" to all three | [Play it](https://orbitapi-production-374bf4ee.up.railway.app/incidents) |
| **1,588 of 1,590** | mistakes that we planted in our own code were caught by our own tests | [The list](docs/planted-mistakes.md) |

Built on what Stellar can do this year: contracts that check a quantum-safe signature (Protocol 30), its exchange, Soroswap, Blend, Circle's bridge, x402 payments, confidential tokens and smart accounts. [What each one does here](#what-it-uses-of-stellar).

## Judging? Start here
Nothing to sign up for, and no wallet. The links open right now. The two commands need only Node 22.

| Time | Do this | What you see |
|---|---|---|
| **1 minute** | Open **[Break it in secret](https://orbitapi-production-374bf4ee.up.railway.app/break)**, choose what to break, press the button | Halley names your secret. You get the Stellar transactions of your change, of our dollar's refusal and of our answer, in that order |
| **1 minute** | `curl -O https://orbitapi-production-374bf4ee.up.railway.app/exam.mjs && node exam.mjs` | The same without our website and without our code. One file marks us on Stellar's own records, and ends with 1 if we are wrong |
| **30 seconds** | [Ask about real money](https://orbitapi-production-374bf4ee.up.railway.app/size?from=USDC&to=EURC&amount=1000) | May 1,000 USDC go out as EURC now? An answer from today's real Stellar network |
| **30 seconds** | [Open a receipt](https://orbitapi-production-374bf4ee.up.railway.app/receipt/84cb8513-02fb-4ffa-9d6f-6151034ec746) and press **Try to cheat** | Your own browser checks 13 signatures, 37 files and 88 transactions. Then it changes one digit, and the check notices |
| **3 minutes** | `git clone https://github.com/darkfallX/halley && cd halley && corepack enable && pnpm install && pnpm demo` | Your own Halley, with its own pools and its own dollar. No key, no settings, no Rust |

Against the four things that are scored:

| | What there is | Where |
|---|---|---|
| **Working product** | It has flown in public since 25 December without anybody pressing a button. Every 5 minutes through the pools, and every hour through Stellar's exchange, Soroswap, Blend and Circle's bridge to Arc and back | [Live](https://orbitapi-production-374bf4ee.up.railway.app/fly), [its first full day](docs/first-public-day.md), [every feature with its proof](docs/what-works.md) |
| **Innovation** | Instead of asking a system if it is well, Halley sends money through it and looks at what comes back. The result lives on Stellar, so a contract can use it. The receipt of your dollar, and of every hourly trip, is stamped by a contract that checks a **quantum-safe signature**, which Stellar can do since Protocol 30 in November 2026 | [How it works](#how-it-works), [the notary](contracts/receipt-notary/src/lib.rs) |
| **Market fit** | A payout service that turns dollars into euros has this question before every payment, and on 27 December the wrong answer cost about $112 of $1,000. One link answers it, and `npm install` brings the client | [What it costs right now](https://orbitapi-production-374bf4ee.up.railway.app/#losses), [use it](#use-it-in-your-app) |
| **Code quality** | 883 automated tests, 88 of them for the contracts, strict types, no known flaw in a library, and one command that checks every claim. It also runs from nothing on Linux, macOS and Windows | [What was checked, claim by claim](docs/checks.md), [planted mistakes](docs/planted-mistakes.md) |

## A walk through everything
Follow it on the [public link](https://orbitapi-production-374bf4ee.up.railway.app), on a laptop or a phone. Ten steps, about five minutes.

### 1. See the dollar in orbit
Open the front page. The ring is the route, the gold dot is the dollar. Below it you read when the last one came home. Scroll down, and the page tells the whole story: you hold dollars, they want euros, a test dollar goes first, a pool cheats, and you know where. Then it shows what the wrong way costs **right now** on the real network. Try $100, $1,000 and $10,000.

![What does the wrong way cost? $112 lost, if $1,000 goes the wrong way. Stellar's own exchange loses nothing, the Aquarius pool $3.90, the Soroswap pool $112](docs/pictures/loss.webp)

### 2. Take a private copy, and break it
Press **Break it in secret**. You get your own copy of the whole route, with its own pools, prices and coins. **Your browser makes the only key that can change it**, and Stellar shows that ours has lost its power. Choose one of 12 breaks, or nothing at all, and how large it should be.

| Choose what | Choose how much |
|---|---|
| ![A ring with the question: Break what? Prices, Pool A, the euro, Pool C, the dollar, or nothing](docs/pictures/choose.webp) | ![Pool C pays 10% less than it says, with a slider and the button Break it](docs/pictures/size.webp) |

Your change goes from your browser straight to Stellar. We are not told.

### 3. Halley says what you did
Our dollar flies on through your copy. If it is refused, Halley has to find the place, the kind of fault and the size, and writes the fingerprint of its answer on Stellar before our program reads your change.

![A broken ring, with the gold dot stopped at a red gap. Pool C pays 10.00% less than it says. It promised 0.9881 dollar and paid 0.8893](docs/pictures/verdict.webp)

### 4. See what it would have done to 100 dollars
Below the answer, three payers go through your broken copy. One checked first and then sent. One sent the same payment through Halley's guard. One is a treasury that asks if the dollar is home.

![Checked, then sent: 89.46 arrived, 9.94 less than promised. The same through Halley's guard: undone in the same moment, the payer still has all 100. A treasury that asks first keeps its money](docs/pictures/money.webp)

### 5. Compare it with the checks everybody has
Is everything up? Are the prices right? Is the offer fair? Would the trade go through? For a pool that quietly pays less, four of five ordinary checks say yes.

![Four ordinary checks say yes. Only the one that counts the coins that would arrive says no: Pool C promises 0.9950, and 0.8955 would arrive](docs/pictures/checks.webp)

### 6. Check the order on Stellar
Your change, our refusal, our answer. Each is a transaction that you can open, and nobody can move it.

![Our own key lost its power over this copy, the change, our dollar was refused, our answer written down for good. Each with a link to Stellar](docs/pictures/order.webp)

### 7. Ask about real money
Press **Send**. Type an amount, choose the coins, and Halley asks every place on the real Stellar network for exactly that amount. It tells you go or wait, what would arrive, and the least you should accept. Further down it shows what would happen to 1, 10, 100, 1,000 and 10,000 real dollars on every route it watches. It only looks. Nothing is sent.

| Can I send this now? | What would happen to real dollars |
|---|---|
| ![1000 USDC to EURC: Go. About 936 EURC would arrive, through the Stellar DEX](docs/pictures/send.webp) | ![Five amounts on several routes of the real network, each with: would come home, or too small for this size](docs/pictures/real.webp) |

### 8. Send a dollar of your own
[Send one](https://orbitapi-production-374bf4ee.up.railway.app/fly) and watch it live. It is usually home in 20 seconds. On the same page you see the public dollar's last 50 laps, and the long trips through real apps.

| Your dollar, home | The public dollar |
|---|---|
| ![Your dollar is home](docs/pictures/back.webp) | ![The public dollar, with a gold dot for each of its last 50 laps](docs/pictures/public.webp) |

### 9. Try to cheat a receipt
Every trip leaves signed files. **Your browser checks them, not our server.** Press *Try to cheat*: it changes one digit, and the ring breaks. Your dollar's receipt is also stamped on Stellar a few seconds later, by a contract that checks a quantum-safe signature.

| It all adds up | One digit changed | Stamped on Stellar |
|---|---|---|
| ![It all adds up: 13 of 13 signatures, 37 of 37 files, 88 of 88 transactions](docs/pictures/receipt.webp) | ![One digit was changed, and the browser noticed](docs/pictures/cheat.webp) | ![Stamped on Stellar with a quantum-safe signature](docs/pictures/stamp.webp) |

### 10. Play back a real incident
[Three incidents of 2026](https://orbitapi-production-374bf4ee.up.railway.app/incidents), second by second, from Stellar's own ledgers. Press **First loss** and see who would have said stop.

![22 February 2026, just before the first loss. Trust the newest price from the feed: fine. Would a dollar come home: stop, first said 10 minutes before the first loss](docs/pictures/february.webp)

### And on a phone
<p>
<img src="docs/pictures/phone-home.webp" width="24%" alt="The front page on a phone">
<img src="docs/pictures/phone-loss.webp" width="24%" alt="What the wrong way costs, on a phone">
<img src="docs/pictures/phone-verdict.webp" width="24%" alt="Halley's answer on a phone">
<img src="docs/pictures/phone-send.webp" width="24%" alt="Asking about a real payment on a phone">
</p>

Light and dark, laptop and phone, by the keyboard and by the accessibility rules: 3,635 checks, no problem found. A first visit fetches less than 200 KB.

## Check us without trusting us
`exam.mjs` is one file. It uses none of our code and needs only Node 22. It takes a private copy, makes its own key, breaks one of 12 things or nothing at random, and then marks our answer on Stellar's own servers. This is what it printed on 27 December:

![The terminal output of node exam.mjs. My secret: Price 1 lies. Halley: Price 1 is wrong, it says 1.05, while Price 2 and the pools say 1.00. PASS in 6.3 seconds](docs/pictures/exam.webp)

![The terminal output of node exam.mjs --laps: 288 laps were written down, 288 came home, 0 did not](docs/pictures/laps.webp)

```sh
curl -O https://orbitapi-production-374bf4ee.up.railway.app/exam.mjs   # or use the one in this repository

node exam.mjs                                               # one secret break, marked on Stellar
node exam.mjs --rounds 5                                    # five of them
node exam.mjs --laps                                        # the last 24 hours of the public dollar
node exam.mjs --recheck evidence/exam/announced-65.json     # our 65 announced breaks, marked again without our server
```

Halley speaks up when more than half a percent goes missing, which is what a wallet usually lets you lose on a trade. You can set your own margin in every question: `&maxLoss=0.2`.

## Why a price is not enough
**22 February 2026.** Somebody bought up a nearly empty market on Stellar and set a false price. Three loans were paid out against it: 1,014,197 USDC and 61,249,278 XLM. We play back the original ledgers, with only what was public at each second:

| Question | Before the first loan | Before the second | Before the third |
|---|---|---|---|
| Is the newest price fine? (what most apps ask) | fine | fine | fine |
| **Would a dollar come home?** (Halley) | **stop** | **stop** | **stop** |

Asked at every ledger, the second question first says stop at 00:10:14 UTC, **10 minutes and 36 seconds before the first loan**. At the worst moment, a dollar that went into that market came back as $0.0099.

**6 December 2026.** Six pools were emptied one after another. In the playback, a watch that looks once a minute begins its second bad look at the first pool 2 minutes and 41 seconds before the second pool is emptied. In the other five there was still 24,546 USDC, 25,917 USDT0, 0.3052 BTC, 246.18 SOL and 10.04 ETH.

These are replays, made from every original ledger of those minutes. Play them on [the website](https://orbitapi-production-374bf4ee.up.railway.app/incidents) or with `pnpm orbit replay --dataset december`. [All three incidents, August included, rule by rule](docs/evidence-register.md#replaying-the-2026-incidents-23-dec-2026).

## How it works
```mermaid
flowchart LR
  subgraph every5["Every 5 minutes, and when you press the button"]
    D((Halley's dollar)) --> G{{Guard}}
    G -->|rules hold| A[Pool A] --> E[euro] --> C[Pool C] --> H((home))
    G -->|refused, with a reason| X[stopped]
  end
  subgraph hourly["Every hour"]
    F((a dollar)) --> SDEX[Stellar's exchange] --> SW[Soroswap] --> BL[Blend] --> ARC[Circle's bridge to Arc and back]
  end
  subgraph stellar["Written on Stellar"]
    R[(Lap record)]
    N[(Quantum-safe stamp)]
  end
  H --> R
  X --> R
  H --> N
  ARC --> N
  R --> T[A contract asks first]
  R --> W[A person sees the ring]
  M[Real Stellar network, watched every minute] --> Q["/v1/send: go, wait or cannot tell"]
  Q --> P[A program asks first]
  M --> AL[Signed alerts]
```

1. **The guard** makes each trade by written rules. It compares two prices, checks the amount, the budget, the age of the request and the fingerprint of the pool's code, makes the swap, and then **counts what arrived**. If a single coin is missing, Stellar undoes the whole trade.
2. **The lap record** keeps if the dollar came home, and until which ledger that answer is fresh. Two of our three reporters must sign before it changes.
3. **Your contract** asks the record. No answer, an old answer or a bad one is a no.
4. **When something stops**, Halley compares what was promised, what was paid and what the prices say, and names the one place that explains it.
5. **After a crash** nothing is paid twice and nothing is forgotten. The hash of a transaction is saved before it is sent, and a new one is made only when the old one is proven dead. A dollar that was away is fetched home.
6. **The notary** takes the fingerprint of a receipt, yours or an hourly trip's, and a second signature, ML-DSA-65, which is made to hold against quantum computers. The contract checks it and writes down when. It has no owner, so any project on Stellar can use it.

### What it uses of Stellar
| | What Halley does with it | On Stellar |
|---|---|---|
| **Soroban contracts** | Seven of our own, in Rust. They trade, refuse, remember and stamp | [Contracts](#contracts) |
| **Protocol 30, ML-DSA in contracts** | The notary checks a quantum-safe signature on the receipt of your dollar and of every hourly trip | [A stamp](https://stellar.expert/explorer/testnet/tx/cbc3219a5220d18d3e33eb0c8c422f04a0c3be7de053a6d6d8a8ff7405166674) |
| **Stellar's exchange and path payments** | The hourly trip, and every real quote | [What we ask](https://orbitapi-production-374bf4ee.up.railway.app/v1/send?from=USDC&to=EURC&amount=1000) |
| **Soroswap** | Our adapter lets the guard trade there | [Refused](https://stellar.expert/explorer/testnet/tx/c30c0464e8581bd0c1cd7116983e9cb6e84dec659204ba522a04d76d570bcea0), [taken](https://stellar.expert/explorer/testnet/tx/0e28d6eca5150269b6bdf53010b8331816b0c6c3961019ca2d267848e3bd3f55) |
| **Blend** | Lends the dollar and takes it back | [Lent](https://stellar.expert/explorer/testnet/tx/dda96d50bc3c3c954c7f5bd1676b8999cd1d26eeb2dfa49b0c806a17465d4123), [back](https://stellar.expert/explorer/testnet/tx/0b6c28510905c16caf2b8b0b4aa72fad550192440cd8177cb9033124c90ba178) |
| **Circle's CCTP** | Over the bridge to Arc, and home | [Left](https://stellar.expert/explorer/testnet/tx/e2b2273706a93792428ede8accc5664a24c2bd0e4553e3e2d65ba579b073ecac), [home](https://stellar.expert/explorer/testnet/tx/6636a163b66dea2ab4cfcd1ff4b5081cb6df4bcba016c43e41a36c6ad05baa19) |
| **Reflector and RedStone** | Two of the price sources for the real network | [What each says](https://orbitapi-production-374bf4ee.up.railway.app/size) |

### More it can do
The same check, for other kinds of money.

| | What Halley does with it | On Stellar |
|---|---|---|
| **x402 and MPP** | Programs pay for a signed report, once or on a running tab | [Paid](https://stellar.expert/explorer/testnet/tx/772948faffb073196e848ee8a318552ac8eaaed9cafab23bb42ea896a199267a) |
| **OpenZeppelin's confidential token** | A payment whose amount is hidden, with one chosen reader | [A proof used twice, refused](https://stellar.expert/explorer/testnet/tx/6128d3d85559fd7b2f798590e8ab4568b5810fb21e4b52848e4ab54f2f391434) |
| **Smart accounts** | An agent with a daily limit that its owner can dismiss, and a lost phone replaced | [The limit](https://stellar.expert/explorer/testnet/contract/CC54SNEHMV34MHDLQEYVHJN57RJOO3XNU5VZVGIYIMQNZUYTN6U5EONG) |

[All the trips, each with its signed receipt](docs/what-works.md#the-trips).

## Use it in your app
**With a link.** No key, no account, from any website or server:

```sh
curl "https://orbitapi-production-374bf4ee.up.railway.app/v1/send?from=USDC&to=EURC&amount=1000"
```

**With our client.** 20 KB, and it needs no other library:

```sh
npm install https://orbitapi-production-374bf4ee.up.railway.app/halley-sdk.tgz
```

```js
import { Halley, mayPay } from 'halley-sdk'

const halley = new Halley('https://orbitapi-production-374bf4ee.up.railway.app')
const answer = await mayPay(halley, { from: 'USDC', to: 'EURC', amount: '1000' })

if (answer.pay) send(answer.path, answer.atLeast) // your own payment code
else console.log('Not now.', answer.why)
```

`mayPay` says yes only to a fresh "go" that fits your question. Silence, an old answer or one that makes no sense is a no. [A small payout program that uses it](examples/payout/pay.ts).

**From a contract.** Three lines before you move money:

```rust
let lap = registry.latest(&symbol_short!("OUT")).ok_or(Reason::NoObservation)?;
if env.ledger().sequence() > lap.expires_ledger { return Err(Reason::StaleObservation); }    // nobody has looked lately
if lap.health != Health::Returned { return Err(Reason::RouteUnhealthy); }                    // the dollar did not come home
```

[Our treasury does it](contracts/orbit-consumer/src/lib.rs), and here it [refuses to trade while the dollar is stuck](https://stellar.expert/explorer/testnet/tx/e55ffda3733df92462fa033d94abdd0495dcb80eed9c6a27e11259a6d5f1053b).

**Be told.** Give Halley an address, and it sends a signed message when a route stops and when it opens again. [A listener in one small file](examples/alerts/listen.ts).

## Contracts
On Stellar's test network. The code on Stellar is the code in this repository, and `pnpm testnet:verify` compares them.

| Contract | What it does | On Stellar |
|---|---|---|
| [Lap record](contracts/orbit-registry) | Keeps whether the dollar came home | [`CAH3…J2XZ`](https://stellar.expert/explorer/testnet/contract/CAH36YX7YUUX65Z5AZWSFKBWMPCJNWV4Z5LHHDF76MV4XEF32JZCJ2XZ) |
| [Guard](contracts/orbit-guard) | Trades by the rules, or refuses and says why | [`CAIX…VSFR`](https://stellar.expert/explorer/testnet/contract/CAIXO46UAD7XDXXW3LUJRQD2Y6RGKFCLK53YDML4CK6A4L3HIXNSVSFR) |
| [Rules](contracts/orbit-policy) | The limits. Every change is a new version | [`CD35…2L25`](https://stellar.expert/explorer/testnet/contract/CD35BZTC5TR6KKD5Y3MGWVAENGWXPUQBA4SO6UYQXYOBLVAPYRD22L25) |
| [Notary](contracts/receipt-notary) | Checks a quantum-safe signature and stamps the receipt | [`CBBT…BELP4`](https://stellar.expert/explorer/testnet/contract/CBBTLJGXWZ27Y3NNYDEG35VTFP3NCYTOHVSJ6DQGAEPMJ3HYGDBBELP4) |
| [Treasury](contracts/orbit-consumer) | A contract that asks the record first | [`CAFJ…O5KL`](https://stellar.expert/explorer/testnet/contract/CAFJCELYVQZJTTGHOMJDI3OYPV3ISSPXOZXRXQIAOFBMA2F5OXSLO5KL) |
| [Soroswap adapter](contracts/soroswap-venue) | Lets the guard trade on Soroswap | [`CDUN…RRKB`](https://stellar.expert/explorer/testnet/contract/CDUNB37M5BRCPVIIHQDPK22ZNOLXWOD7E5RYD6TRWLY4Q5WYAFR6RRKB) |
| [Agent's limit](contracts/agent-limit) | A daily spending limit for a program with a smart account | [`CC54…EONG`](https://stellar.expert/explorer/testnet/contract/CC54SNEHMV34MHDLQEYVHJN57RJOO3XNU5VZVGIYIMQNZUYTN6U5EONG) |

### One secret break, from start to end
The round in the pictures above, in the order Stellar wrote it down. The whole of it took 15 seconds.

| Ledger | What happened | On Stellar |
|---|---|---|
| 6,461,809 | A browser's key makes Pool C pay 10% less. Nobody is told | [the change](https://stellar.expert/explorer/testnet/tx/419327fbb056be4e7cfabe07e630b42fd7c9c7b274c79a87a6b5f8d69ae9a3cc) |
| 6,461,809 | Halley's dollar gets through Pool A, and is refused at Pool C | [refused](https://stellar.expert/explorer/testnet/tx/6f81dcceca08bc60c8821faf0d0c6c065fc29f080e8669955d6ff1b4deea5ba3) |
| 6,461,810 | A payment of 100 goes through the guard: undone, the payer keeps all 100 | [held back](https://stellar.expert/explorer/testnet/tx/dadbb9e1b332ce2db447a5cc5307596940c6d3093db76bd26f3fd23e354b061f) |
| 6,461,811 | The same payment without the guard: 89.46 arrives, 9.94 less than promised | [short](https://stellar.expert/explorer/testnet/tx/02081e438908e59737bfd9a4b65449d3976ab1f083cae8d4bc687bd63ba919ac) |
| 6,461,811 | Halley writes down the fingerprint of its answer: *Pool C pays 10.00% less than it says* | [the answer](https://stellar.expert/explorer/testnet/tx/641d4b9ec23d225742fa78ef35745f0f3b57ea9d3a77131f1538ee48d5d9a0bb) |
| 6,461,812 | The treasury asks if the dollar is home, and keeps its money | [no trade](https://stellar.expert/explorer/testnet/tx/a450fc707eccd0c5489da5a56e2099cfa4382f26485136ad309846c453ce077b) |

### One long trip, over the bridge and back
27 December, 02:04 UTC. The hourly trip crossed to another network and came home in 38 seconds. Nobody pressed a button.

| What happened | Look it up |
|---|---|
| A dollar sets out | [out](https://stellar.expert/explorer/testnet/tx/b9e458797de9f2396614d3dcf03862bb2c33353ac842939da85217603ade65b7) |
| The bridge may take exactly this dollar, and no more | [allowed](https://stellar.expert/explorer/testnet/tx/fe270ae8baeefc041a9666f1070c1585e72fb26571959ef12d91d84c47a55570) |
| It leaves Stellar | [left](https://stellar.expert/explorer/testnet/tx/ca690ef59167ebffdc89f8cb5dc0c192ac891a15e787ac278331a94296934070) |
| Circle delivers it to Arc, another network | [on Arc](https://testnet.arcscan.app/tx/0x5807911968a5c645e89a98c0178d4398d5698c87ff04c716d4608af5bc55d8b7) |
| It leaves Arc again | [left Arc](https://testnet.arcscan.app/tx/0x0005c126f1b234aef2e6cd634f7ea46be23104cb563c54bb4852d84edc79da4c) |
| We try to change the name on the way, and to deliver it a second time | Circle's contracts say no to both |
| It is back on Stellar: 0.88 of the dollar. 0.07 paid Circle's delivery, 0.05 stayed on Arc for fees | [home](https://stellar.expert/explorer/testnet/tx/872a65709e2f5bae62ee45c46b0e49e95a9efdea0a2d732fa93d0318c215fe18) |
| It goes back to the account it came from | [given back](https://stellar.expert/explorer/testnet/tx/35c63a3457857261b4a795c5b5b0ed6a2dd38fdc2723bcd61f4508a8c7bfb812) |

### More transactions worth opening
A refusal by our guard is a normal transaction that moved nothing. A trade that Stellar had to undo shows as failed. Both are what should happen.

| What happened | On Stellar |
|---|---|
| Our first dollar went out, and came home | [out](https://stellar.expert/explorer/testnet/tx/f29dcad7c794244e1ffea22a44c25a9b6fdb1e32fdf25a4da4fe5ae85dafcc14), [home](https://stellar.expert/explorer/testnet/tx/769d7515241e900ff23cd6fdc2888ed5e7ba82591ee16eb6fb7c50c1906a1363) |
| 10,000 on the same route was refused: it would lose too much | [refused](https://stellar.expert/explorer/testnet/tx/e1e49f012b2e362a4999aa82e60b6b12f87359e1460976f801214d579a0092b5) |
| A pool promised 99.60 and paid 89.64. The guard had the same trade undone | [without](https://stellar.expert/explorer/testnet/tx/fd1acbb77bdf679e764b6152b8be811cab364da37dc89f45641db82543f34f5d), [with the guard](https://stellar.expert/explorer/testnet/tx/1814668aac38245d86ec1b6116b982344f70d0c8a2a6c04b97a4a9af56d7b8cb) |
| The February market, built again: 1 dollar came back as 0.0093. The guard refused it | [without](https://stellar.expert/explorer/testnet/tx/ecc2f6af4e2d464c28a113c44c3ba8a4b9f5cb8cf3ff6dc0c3594776e3363770), [with the guard](https://stellar.expert/explorer/testnet/tx/1dc9ef262f03917eca78ed1c07001f7892528b0079cb1cc43b5021caf54ecfa5) |
| A receipt was stamped with a quantum-safe signature | [stamped](https://stellar.expert/explorer/testnet/tx/cbc3219a5220d18d3e33eb0c8c422f04a0c3be7de053a6d6d8a8ff7405166674) |
| The exam's own secret break, and Halley's dollar refused right after | [the break](https://stellar.expert/explorer/testnet/tx/f3c37554e296367accf839f618be17f44595e3f43550acff5bac945e4ba176b4), [refused](https://stellar.expert/explorer/testnet/tx/8e13bc6b418777efee72cb4391df24143e54e9ff83bd697bbf0325757e3480a5) |

## Run it yourself
You need git and [Node](https://nodejs.org) 22.18 or newer. No Rust, no wallet, no key, no settings.

**1. Get it.**
```sh
git clone https://github.com/darkfallX/halley
cd halley
corepack enable      # gives you pnpm 10
pnpm install
```

**2. Start it.** It checks your computer, starts, and opens http://127.0.0.1:8787 in your browser.
```sh
pnpm demo
```
On its first start your copy makes its own accounts, coins, pools and contracts on the test network, with free test money. That takes a minute or two, and the page shows how far it is. After that it flies by itself, like the public one.

**3. Break yours.** With the server running, in a second terminal:
```sh
node exam.mjs --server http://127.0.0.1:8787     # one secret break against your own copy
pnpm orbit run                                   # one dollar, there and back, step by step
pnpm orbit experiment --scenario poor-execution  # a pool that promises one price and pays another
pnpm orbit full                                  # one dollar through four apps in turn, about five minutes
```

**4. Ask about the real network.** These send nothing.
```sh
node examples/payout/pay.ts --amount 2500        # should 2,500 USDC go out as EURC now?
pnpm orbit mirror                                # what would happen to a real dollar on every route
pnpm orbit replay --dataset february             # the February incident, second by second
```

**5. Check every claim.**
```sh
pnpm check                                       # every test, every claim, every receipt. --quick leaves out the internet
pnpm check:mistakes                              # plants small mistakes in a copy of our code: do our tests notice?
```

No internet in the room? `pnpm demo:offline` shows what can be shown without it. With Docker: `docker build -t halley . && docker run -p 8787:8787 halley`. To change the contracts you need Rust 1.99.1 and Stellar CLI 30: `pnpm test:contracts`, `pnpm contracts:build`, `pnpm testnet:deploy`. [All commands](docs/commands.md).

<details>
<summary><b>If something does not start</b></summary>

- `pnpm run doctor` looks at your Node version, the port, the disk and the connection to Stellar, and says what to do.
- Port 8787 is taken: `PORT=8790 pnpm demo`, or in PowerShell `$env:PORT=8790; pnpm demo`.
- `corepack` is not there: `npm install -g pnpm@10`.
- The test network is slow at times. Halley waits, tries again and says so on the page.

</details>

## Tested like money depends on it
| | |
|---|---|
| **883 automated tests** | 795 for the program and 88 for the contracts. All pass. [The full table, claim by claim](docs/checks.md) |
| **1,590 planted mistakes** | One at a time, in a copy of our code. Our tests caught 1,588 of them. [See them](docs/planted-mistakes.md) |
| **35 signed receipts** | Every one in this repository is looked up again on Stellar by `pnpm check` |
| **13 of 13** | kinds of secret break, each tried live. [The rounds](evidence/exam/README.md) |
| **Three systems** | Linux, macOS and Windows, each from nothing, 8 of 8 steps. [Their reports](docs/fresh-copies) |
| **20 of 20** | full visits to the public link from GitHub's computers, as phone and laptop, four of them on a slow line. Half saw the first words after 0.2 seconds, and nobody waited longer than 0.5. All 20 dollars came home. [Timed](docs/visits.json) |
| **3,635 accessibility checks** | Every page, light and dark, phone and laptop, by keyboard. No problem found |
| **The live link runs this code** | [It names its commit](https://orbitapi-production-374bf4ee.up.railway.app/v1/version). Compare it with this repository |
| **Every push** | runs types, tests, contracts, secrets and claims on GitHub. [Checks](.github/workflows/checks.yml) |

## What is in here
```
apps/api          the server: laps, rounds, alerts, the API and the notary's worker
apps/web          the website
apps/cli          pnpm orbit, pnpm check and the drills
contracts/        our Soroban contracts, in Rust, with their tests
packages/         one job each: money, routes, prices, evidence, replay, the client (sdk) ...
evidence/         signed receipts of real test-network runs
datasets/         the three incidents, from Stellar's original ledgers
examples/         a payout program that asks first, and a listener for alerts
exam.mjs          the exam. One file, no dependencies
```

Halley's own money is test money, on Stellar's test network. That is what lets anybody break it, as often as they like, for free. The pools of the short laps are ours, so that you can break them. The long trips go through the test-network contracts of Soroswap, Blend, Circle, x402, OpenZeppelin and Stellar's exchange. The question before a payment reads the real network.

[What works, piece by piece](docs/what-works.md) · [Everything we measured, and how](docs/evidence-register.md) · [The demo in three minutes](docs/demo.md) · [Running Halley for others](docs/running-halley.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [What changed](CHANGELOG.md)

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail). [MIT licence](LICENSE).
