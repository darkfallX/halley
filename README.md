<div align="center">

# Halley

**One dollar, in permanent orbit around Stellar. If it stops, you know exactly where.**

Check a Stellar payout before you send it.

[![Checks](https://github.com/darkfallX/halley/actions/workflows/checks.yml/badge.svg)](https://github.com/darkfallX/halley/actions/workflows/checks.yml)
[![Exam](https://github.com/darkfallX/halley/actions/workflows/exam.yml/badge.svg)](https://github.com/darkfallX/halley/actions/workflows/exam.yml)
[![Stellar, Protocol 30](https://img.shields.io/badge/Stellar-Protocol_30-ffb800)](#what-it-uses-of-stellar)
[![MIT](https://img.shields.io/badge/licence-MIT-0a0d14)](LICENSE)

[See the recorded test](https://orbitapi-production-374bf4ee.up.railway.app/round/7c3646d2-5147-44c5-a341-89d16b0f069e) · [Try your own](https://orbitapi-production-374bf4ee.up.railway.app/break) · [Check a quote](https://orbitapi-production-374bf4ee.up.railway.app/size?from=USDC&to=EURC&amount=1000) · [Run locally](#run-it-yourself)

[Watch the full walkthrough (8 min)](https://youtu.be/EMei7cFGeoE) · [Watch the short film on X](https://x.com/Darkfall_x/status/2137573129040081157)

[![Halley identifies the short payment at Pool C in a recorded Stellar testnet round](docs/pictures/verdict.webp)](https://orbitapi-production-374bf4ee.up.railway.app/round/7c3646d2-5147-44c5-a341-89d16b0f069e)

<sub>We told a test pool to pay 25% less than it quotes. The dollar stopped there, and Halley named the pool and the amount.</sub>

</div>

You’ve got USDC. Someone’s waiting for euros. How many will they actually get?

On 27 December at 17:16 UTC we asked Halley about [two payouts in the same second](evidence/mainnet/2026-12-27-payouts.json). Same currencies, same three places, same limit of 0.5% below the reference price.

| Amount | Best quote we got | Halley’s answer |
|---|---|---|
| 1,000 USDC | 936.59 EURC on the Stellar DEX | **Go.** The minimum was 929.9454699 EURC. |
| 1,000,000 USDC | 195,189.01 EURC on Aquarius | **Wait.** None of the three routes met our limit. |

Those mainnet quotes have expired. No money changed hands. [Check your amount now](https://orbitapi-production-374bf4ee.up.railway.app/size).

Comparing quotes got us to a second question. What if a pool agrees to your minimum and pays you less anyway?

## One pool, two payments

We built a pool on **Stellar testnet** that can do exactly that. It quoted 99.40 test dollars for 100 test euros. We signed two orders with the same minimum, then changed the pool so it would pay 25% less.

| What we sent | What happened |
|---|---|
| [Straight to Pool C](https://stellar.expert/explorer/testnet/tx/e8c0ba1b711b029793e1ab463e644ed81642b9f87f2fe9a2fe65e9ae5f11252b) | Stellar recorded a successful swap. Only **74.55 test dollars** arrived. |
| [Through Halley’s guard](https://stellar.expert/explorer/testnet/tx/46e873a31b64db8499e79765f26375b45d12ef69b795f89879151647f4ffffe6) | The guard checked the balances inside the transaction. Stellar undid the swap. The payer kept **all 100 test euros**. |
| [A treasury checking the route](https://stellar.expert/explorer/testnet/tx/7462e7a37ad687cf32a7172574f67418aaeaf00610e746e23c9ecb83a3301f4a) | Halley’s test dollar had stopped at Pool C. The treasury read that result on Stellar and held off on its next trade. |

### Wouldn’t a minimum already cover this?

For a Stellar strict-send path payment, yes. Set `destMin`. A router can also find you a better quote. The issue here is trusting a contract to deliver what it quotes. [Our test pool](contracts/lab-pool/src/lib.rs) checks the minimum against the quote, then sends less. Simulating balance changes catches it if the fault is already there. [The guard](contracts/orbit-guard/src/lib.rs) checks what actually left and arrived when the swap runs.

We use our own lab tokens, ODEUR and ODUSD, for this test. **Mainnet is read-only.** A test lap tells you what happened on that test route. For a real payout, Halley checks live quotes separately and your payment has to enforce the minimum.

## Judging? Start here

No wallet, account or key needed. The saved checks need Node 22.18 or newer and access to Stellar testnet. They don’t need a running Halley server.

1. **[Open the recorded test](https://orbitapi-production-374bf4ee.up.railway.app/round/7c3646d2-5147-44c5-a341-89d16b0f069e)** and press **Compare the two payments**. [All six transactions](#the-pool-c-test-on-stellar) are below.
2. **[Break a fresh route](https://orbitapi-production-374bf4ee.up.railway.app/break)**. Pick a pool or leave everything working. Watch where the dollar stops. You can also [change one digit in a receipt](https://orbitapi-production-374bf4ee.up.railway.app/receipt/84cb8513-02fb-4ffa-9d6f-6151034ec746) and see what the browser catches.
3. **[Ask about 1,000 USDC](https://orbitapi-production-374bf4ee.up.railway.app/size?from=USDC&to=EURC&amount=1000)**. Change it to [1,000,000](https://orbitapi-production-374bf4ee.up.railway.app/size?from=USDC&to=EURC&amount=1000000). Compare what each route offers and whether it meets your limit. [Try it in code](#use-it-in-your-app).
4. **Check the evidence** from the repository root. No package install needed for these two commands.

```sh
node exam.mjs --recheck evidence/exam/pool-c.json
node exam.mjs --recheck evidence/exam/every-break.json
```

| What to look for | Where to check |
|---|---|
| Working product | [The public dollar](https://orbitapi-production-374bf4ee.up.railway.app/fly) goes out every five minutes. In [one 24-hour run](docs/first-public-day.md) starting 25 December at 15:55 UTC, all 288 scheduled test dollars came home. [The hourly trip](#one-long-trip-over-the-bridge-and-back) also uses Stellar’s exchange, Soroswap, Blend and Circle’s bridge. |
| Innovation | A payment checks balances in the same transaction. A [separate contract](contracts/orbit-consumer/src/lib.rs) can decline the next trade based on a fresh [lap record](contracts/orbit-registry/src/lib.rs). Two of three reporters we run must sign that record. |
| Market fit | A payout team can keep its router and compare the same payment against [a second quote and a minimum](examples/payout/pay.ts). Here are actual responses for [go](evidence/mainnet/2026-12-26-send-go.json), [wait](evidence/mainnet/2026-12-26-send-wait.json) and [cannot tell](evidence/mainnet/2026-12-26-send-cannot-tell.json). |
| Code quality | [Tests by claim and commit](docs/checks.md), [contract verification](#contracts), [clean installs on three systems](docs/fresh-copies), and [what each feature does today](docs/what-works.md). |

## A walk through everything

### 1. See the dollar in orbit

[Open Halley](https://orbitapi-production-374bf4ee.up.railway.app). The gold dot is the dollar. A full ring means it came home. A gap shows where it stopped. Scroll down to watch what happens when a pool cheats, and to compare quotes for $100, $1,000 and $10,000.

[![The front page: one dollar, in permanent orbit around Stellar](docs/pictures/home.webp)](https://orbitapi-production-374bf4ee.up.railway.app)

<a href="https://orbitapi-production-374bf4ee.up.railway.app/#losses"><img src="https://orbitapi-production-374bf4ee.up.railway.app/v1/losses.svg" width="820" alt="Latest Stellar mainnet USDC to EURC quotes and the estimated shortfall against the reference price"></a>

*The server draws this from its latest look at mainnet. Check the time on the picture. The dollar amounts estimate the gap from the reference price. They’re separate from the difference between two quotes.*

### 2. Change a pool

Press **Break it in secret**. You get a separate copy of the test route. Your browser creates the key that can change it. Pick one of 12 faults or leave the route healthy.

| Choose what to change | Set how much |
|---|---|
| ![The ring lets you pick a pool, a price, a token or nothing](docs/pictures/choose.webp) | ![Choosing a shortfall on Pool C](docs/pictures/size.webp) |

### 3. Follow the test dollar

Your browser submits the change directly to Stellar. On a healthy route, Pool A turns a test dollar into euros and Pool C turns it back. In [the saved round](https://orbitapi-production-374bf4ee.up.railway.app/round/7c3646d2-5147-44c5-a341-89d16b0f069e), Halley identified Pool C and the 25% shortfall about seven seconds after the change. That time excludes setup.

### 4. Compare the payments

Below the ring you can see what happened to the two orders for 100 test euros and what the treasury did next.

![The direct swap delivered 74.55 test dollars. The guard reversed the other swap. The treasury sat this one out.](docs/pictures/money.webp)

### 5. See which checks caught it

After the change, the pool was up, prices agreed, the offer looked fair and the call could succeed. Only the simulation that counted what would arrive raised the alarm.

![Four checks missed the shortfall. The balance simulation caught it.](docs/pictures/checks.webp)

### 6. Check the order on Stellar

The transactions establish when the change, refusal and answer landed. Once the change lands it’s public. A ledger can’t tell you when a server first read it.

![The handover, the change, the refused lap and the answer each link to a Stellar transaction](docs/pictures/order.webp)

### 7. Check a payout

Press **Send** to ask about an amount. Halley only reads mainnet. A **go** gives you the route, expected amount and the smallest amount to accept. **Wait** means there’s a reason to hold off. **Cannot tell** means we couldn’t establish an answer.

| The quote on 27 December | The three offers for that payout |
|---|---|
| ![A 1,000 USDC quote with the exact EURC minimum](docs/pictures/send.webp) | ![The highest and lowest offers differed by just over 106 EURC](docs/pictures/example.webp) |

### 8. Send a dollar of your own
[Send one](https://orbitapi-production-374bf4ee.up.railway.app/fly) and watch it live. How long it takes depends on the test network. On the same page you see the public dollar's last 50 laps, and the long trips through real apps.

| Your dollar, home | The public dollar |
|---|---|
| ![Your dollar is home](docs/pictures/back.webp) | ![The public dollar, with a gold dot for each of its last 50 laps](docs/pictures/public.webp) |

### 9. Try to cheat a receipt
Every trip leaves signed files. Your browser checks them. Press **Try to cheat** and it changes one digit. Watch the ring break. Your dollar's receipt is also stamped on Stellar a few seconds later, by a contract that checks a quantum-safe signature.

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

We check the first visit on a phone, a desktop and a slow connection. The budget is 200 KB. [See the timed visits](docs/visits.json).

## Check the evidence

`exam.mjs` is a standalone Node script in this repository. It can run a new test or check saved results against Stellar’s public records. It checks the order within a ledger too.

```sh
node exam.mjs                                              # one new round on the public copy
node exam.mjs --laps                                       # rolling 24 hours of test laps
node exam.mjs --recheck evidence/exam/announced-65.json     # all 65, including unfinished rounds
```

| Test | Result | How to read it |
|---|---|---|
| [One of each case](evidence/exam/every-break.json) | 13 right out of 13 | Twelve faults and one healthy route. This is the short check. |
| [Schedule announced in advance](evidence/exam/README.md) | 56 right out of 65, 0 wrong, 9 unfinished | We got 53 faults and 3 healthy controls right. In eight rounds we couldn’t get a copy. In another we lost contact after making the change. Median time from change to answer was six seconds among completed rounds. |
| [Repeat on 27 December](evidence/exam/README.md#the-repeat-on-27-december) | 34 right, 0 wrong, 31 unfinished | Our connection failed. In a separate run of the 31 cases we couldn’t start, we got 30 right and one timed out. Both files are available. |

The recheck returns `0` if everything passed, `1` for a wrong result and `2` for incomplete evidence. **Expect exit 2 on the original 65.** We ran these tests ourselves. A fresh round on your own machine is a good way to check our work.

![A standalone check identifying which price changed](docs/pictures/exam.webp)

![A 24-hour check on 26 December counted 288 test laps home](docs/pictures/laps.webp)

### One alert we got wrong

At 13:26 UTC on 25 December, Halley flagged a $10 round trip through three currencies on the Stellar DEX. We’d skipped a route because it used the same trade twice. That was our pricing mistake. We now price the second trade and check smaller amounts against larger ones. [What happened and how we fixed it](docs/evidence-register.md#counting-ourselves-and-what-went-wrong-26-dec-2026).

### What a replay can tell us

On 22 February 2026, three loans went out against a distorted price. We replayed the original Stellar ledgers using only information available at each step.

| Rule evaluated at the relevant ledgers | Loans it would have stopped |
|---|---|
| Accept the latest price from one feed | 0 of 3 |
| Require two sources to agree within 1.5% | 3 of 3 |
| Check whether a dollar would come home | 3 of 3 |

The lap rule first called for a stop 10 minutes and 36 seconds before the first loan. In one 79-second stretch, a dollar would have come back as $0.0099. A five-minute schedule would have sampled that stretch for only 26% of possible start times. Timing matters. This was a replay.

[Play February, August or December](https://orbitapi-production-374bf4ee.up.railway.app/incidents). We designed some rules after we knew what happened. [The register labels each rule and compares the results](docs/evidence-register.md#replaying-the-2026-incidents-23-dec-2026).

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

1. **The guard** makes each trade by written rules. It compares two prices, checks the amount, the budget, the age of the request and the fingerprint of the pool's code, makes the swap, and then **counts what arrived**. If the balance changes fall outside the order’s limits, Stellar undoes the swap.
2. **The lap record** says whether the dollar came home and when that answer expires. Two of our three reporters must sign before it changes.
3. **Your contract** asks the record. No answer, an old answer or a bad one is a no.
4. **When something stops**, Halley compares what was promised, what was paid and what the prices say, and names the one place that explains it.
5. **After a crash**, Halley checks the transaction hash it saved before sending. It waits for proof the first payment can no longer land before trying another.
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
Ask about a payment with one read-only request. No key needed.

```sh
curl "https://orbitapi-production-374bf4ee.up.railway.app/v1/send?from=USDC&to=EURC&amount=1000"
```

The client has no runtime dependencies.

```sh
npm install https://orbitapi-production-374bf4ee.up.railway.app/halley-sdk.tgz
```

```js
import { Halley, mayPay } from 'halley-sdk'

const halley = new Halley('https://orbitapi-production-374bf4ee.up.railway.app')
const answer = await mayPay(halley, { from: 'USDC', to: 'EURC', amount: '1000' })

if (answer.pay) console.log(answer.place, answer.path, answer.atLeast, answer.contract)
else console.log('Not now.', answer.why)
```

[`mayPay`](examples/payout/pay.ts) accepts a fresh go for the amount and pair you asked about. The example only prints the result. For a strict-send path payment use `atLeast` as `destMin`. If you see a contract address, check the venue and how it enforces your minimum. A native path payment won’t call that contract.

Try the same amounts with your own router. Compare the venue, the amount that would arrive, the minimum and whether you would send. The default limit is 0.5% below the reference price. Ask the two services close together so the price has less time to move.

```sh
node examples/payout/pay.ts --amount 1000 --maxLoss 0.5
node examples/payout/pay.ts --amount 1000000 --maxLoss 0.5
```

Both run right after `git clone`, with nothing to install. This example exits with 0 for a go or 2 for a hold. Neither command sends a payment.

A Soroban contract on the test route can check the latest lap before it trades.

```rust
let lap = registry.latest(&symbol_short!("OUT")).ok_or(Reason::NoObservation)?;
if env.ledger().sequence() > lap.expires_ledger { return Err(Reason::StaleObservation); }    // nobody has looked lately
if lap.health != Health::Returned { return Err(Reason::RouteUnhealthy); }                    // the dollar did not come home
```

[Our treasury does it](contracts/orbit-consumer/src/lib.rs), and here it [refuses to trade while the dollar is stuck](https://stellar.expert/explorer/testnet/tx/e55ffda3733df92462fa033d94abdd0495dcb80eed9c6a27e11259a6d5f1053b).

**Be told.** Give Halley an address, and it sends a signed message when a route stops and when it opens again. [A listener in one small file](examples/alerts/listen.ts).

## Contracts
These are the public copy’s Stellar testnet addresses. Run `pnpm testnet:verify` to compare both [the public deployment](config/testnet/public.json) and the original one with the saved contract code. After a fresh `pnpm contracts:build`, use `pnpm testnet:verify --built` to check the build against those files.

| Contract | What it does | On Stellar |
|---|---|---|
| [Lap record](contracts/orbit-registry) | Keeps whether the dollar came home | [`CAH3…J2XZ`](https://stellar.expert/explorer/testnet/contract/CAH36YX7YUUX65Z5AZWSFKBWMPCJNWV4Z5LHHDF76MV4XEF32JZCJ2XZ) |
| [Guard](contracts/orbit-guard) | Trades by the rules, or refuses and says why | [`CAIX…VSFR`](https://stellar.expert/explorer/testnet/contract/CAIXO46UAD7XDXXW3LUJRQD2Y6RGKFCLK53YDML4CK6A4L3HIXNSVSFR) |
| [Rules](contracts/orbit-policy) | The limits. Every change is a new version | [`CD35…2L25`](https://stellar.expert/explorer/testnet/contract/CD35BZTC5TR6KKD5Y3MGWVAENGWXPUQBA4SO6UYQXYOBLVAPYRD22L25) |
| [Notary](contracts/receipt-notary) | Checks a quantum-safe signature and stamps the receipt | [`CBBT…BELP4`](https://stellar.expert/explorer/testnet/contract/CBBTLJGXWZ27Y3NNYDEG35VTFP3NCYTOHVSJ6DQGAEPMJ3HYGDBBELP4) |
| [Treasury](contracts/orbit-consumer) | A contract that asks the record first | [`CAFJ…O5KL`](https://stellar.expert/explorer/testnet/contract/CAFJCELYVQZJTTGHOMJDI3OYPV3ISSPXOZXRXQIAOFBMA2F5OXSLO5KL) |
| [Soroswap adapter](contracts/soroswap-venue) | Lets the guard trade on Soroswap | [`CDUN…RRKB`](https://stellar.expert/explorer/testnet/contract/CDUNB37M5BRCPVIIHQDPK22ZNOLXWOD7E5RYD6TRWLY4Q5WYAFR6RRKB) |
| [Agent's limit](contracts/agent-limit) | A daily spending limit for a program with a smart account | [`CC54…EONG`](https://stellar.expert/explorer/testnet/contract/CC54SNEHMV34MHDLQEYVHJN57RJOO3XNU5VZVGIYIMQNZUYTN6U5EONG) |

### The Pool C test on Stellar

[Recorded on 27 December 2026](evidence/exam/pool-c.json). The quote for 100 ODEUR was a simulation of 99.4029833 ODUSD. Both orders specified a minimum of **98.9059684 ODUSD**. The amounts here are lab tokens on testnet.

| Ledger | What happened | Transaction |
|---|---|---|
| 6,465,219 | We set Pool C to pay 25% less. | [Change](https://stellar.expert/explorer/testnet/tx/b353467e9502d8946448dd31793c732561020f5cf95a3aa0e8bf61f5e18079dc) |
| 6,465,220 | The test dollar stopped at Pool C. | [Lap](https://stellar.expert/explorer/testnet/tx/9bf751ed2d11d7163c4138e4becba8a59951fb5e0ad25248f2c9908816aeb728) |
| 6,465,221 | The guarded swap failed and the payer kept the input tokens. | [Guard](https://stellar.expert/explorer/testnet/tx/46e873a31b64db8499e79765f26375b45d12ef69b795f89879151647f4ffffe6) |
| 6,465,222 | Halley recorded the fingerprint of the answer naming Pool C and 25%. | [Answer](https://stellar.expert/explorer/testnet/tx/59d624c109b5ed18d739880907c2c528d46153b0655355f663d6f38e2a5ab675) |
| 6,465,222 | The direct swap succeeded and paid 74.5507613 ODUSD. | [Transfers](https://horizon-testnet.stellar.org/transactions/e8c0ba1b711b029793e1ab463e644ed81642b9f87f2fe9a2fe65e9ae5f11252b/operations) |
| 6,465,223 | The treasury declined the next trade. | [Treasury](https://stellar.expert/explorer/testnet/tx/7462e7a37ad687cf32a7172574f67418aaeaf00610e746e23c9ecb83a3301f4a) |

Two entries share a ledger. Stellar’s transaction order puts the answer first. Run `node exam.mjs --recheck evidence/exam/pool-c.json` to check that order, the two minimums and the direct transfers. The [saved Horizon extracts](packages/blind/test/pool-c-horizon.json) also let the regression test run offline.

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
A refusal before a swap can appear as a successful call that moved nothing. When the guard stops a swap after checking balances, Stellar records a failed transaction.

| What happened | On Stellar |
|---|---|
| Our first dollar went out, and came home | [out](https://stellar.expert/explorer/testnet/tx/f29dcad7c794244e1ffea22a44c25a9b6fdb1e32fdf25a4da4fe5ae85dafcc14), [home](https://stellar.expert/explorer/testnet/tx/769d7515241e900ff23cd6fdc2888ed5e7ba82591ee16eb6fb7c50c1906a1363) |
| 10,000 on the same route was refused: it would lose too much | [refused](https://stellar.expert/explorer/testnet/tx/e1e49f012b2e362a4999aa82e60b6b12f87359e1460976f801214d579a0092b5) |
| A pool promised 99.60 and paid 89.64. The guard had the same trade undone | [without](https://stellar.expert/explorer/testnet/tx/fd1acbb77bdf679e764b6152b8be811cab364da37dc89f45641db82543f34f5d), [with the guard](https://stellar.expert/explorer/testnet/tx/1814668aac38245d86ec1b6116b982344f70d0c8a2a6c04b97a4a9af56d7b8cb) |
| The February market, built again: 1 dollar came back as 0.0093. The guard refused it | [without](https://stellar.expert/explorer/testnet/tx/ecc2f6af4e2d464c28a113c44c3ba8a4b9f5cb8cf3ff6dc0c3594776e3363770), [with the guard](https://stellar.expert/explorer/testnet/tx/1dc9ef262f03917eca78ed1c07001f7892528b0079cb1cc43b5021caf54ecfa5) |
| A receipt was stamped with a quantum-safe signature | [stamped](https://stellar.expert/explorer/testnet/tx/cbc3219a5220d18d3e33eb0c8c422f04a0c3be7de053a6d6d8a8ff7405166674) |
| The exam's own secret break, and Halley's dollar refused right after | [the break](https://stellar.expert/explorer/testnet/tx/f3c37554e296367accf839f618be17f44595e3f43550acff5bac945e4ba176b4), [refused](https://stellar.expert/explorer/testnet/tx/8e13bc6b418777efee72cb4391df24143e54e9ff83bd697bbf0325757e3480a5) |

## Run it yourself
You need git and [Node](https://nodejs.org) 22.18 or newer. The demo creates its own test keys and works with the default settings. You can leave [the environment file](.env.example) alone.

**1. Get it.**
```sh
git clone https://github.com/darkfallX/halley
cd halley
corepack enable      # gives you pnpm 10
pnpm install --frozen-lockfile
```

**2. Start it.** It checks your computer, starts, and opens http://127.0.0.1:8787 in your browser.
```sh
pnpm demo
```
On the first run Halley makes accounts, lab tokens, pools and contracts on testnet. Give it a few minutes. On [a clean Windows checkout](docs/evidence-register.md#starting-a-clean-copy-27-dec-2026), we saw the first dollar home about four minutes after starting the server. You can [check the recorded test](#judging-start-here) while it sets up.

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

**5. Check the evidence and tests.**
```sh
pnpm check                                       # every test, every claim, every receipt. --quick leaves out the internet
pnpm check:mistakes                              # plants small mistakes in a copy of our code: do our tests notice?
```

After installing, `pnpm demo:offline` checks signed receipts and replays February without internet. It runs the contract tests too if Rust and the required crates are cached. A skipped section is labelled partial. With Docker: `docker build -t halley . && docker run -p 8787:8787 halley`. To change the contracts you need Rust 1.99.1 and Stellar CLI 30: `pnpm test:contracts`, `pnpm contracts:build`, `pnpm testnet:deploy`. [All commands](docs/commands.md).

<details>
<summary><b>If something does not start</b></summary>

- `pnpm run doctor` looks at your Node version, the port, the disk and the connection to Stellar, and says what to do.
- Port 8787 is taken: `PORT=8790 pnpm demo`, or in PowerShell `$env:PORT=8790; pnpm demo`.
- `corepack` is not there: `npm install -g pnpm@10`.
- The test network is slow at times. Halley waits, tries again and says so on the page.

</details>

## How we test it

- [The check report](docs/checks.md) names the commit, the test results and which claims they cover. [GitHub checks](.github/workflows/checks.yml) run on pushes.
- We changed one thing at a time in a copy of the code. [The tests caught 1,588 of 1,590 changes](docs/planted-mistakes.md).
- [Timed visits](docs/visits.json) follow test dollars from a fresh browser to their receipts. These are automated runs.
- [The public server reports its version](https://orbitapi-production-374bf4ee.up.railway.app/v1/version). You can compare it to the checkout you’re running.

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

[What works, piece by piece](docs/what-works.md) · [Everything we measured, and how](docs/evidence-register.md) · [Short walkthrough](docs/demo.md) · [Running Halley for others](docs/running-halley.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [What changed](CHANGELOG.md)

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail). [MIT licence](LICENSE).
