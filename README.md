<div align="center">

# Halley

**One dollar, in permanent orbit around Stellar. If it stops, you know exactly where.**

**Get a fair price, or keep your money.** Halley writes the fair price into your swap before you sign it. If less would arrive, Stellar cancels it.

[![Checks](https://github.com/darkfallX/halley/actions/workflows/checks.yml/badge.svg)](https://github.com/darkfallX/halley/actions/workflows/checks.yml)
[![Exam](https://github.com/darkfallX/halley/actions/workflows/exam.yml/badge.svg)](https://github.com/darkfallX/halley/actions/workflows/exam.yml)
[![MIT](https://img.shields.io/badge/licence-MIT-0a0d14)](LICENSE)

[**Open Halley**](https://gethalley.up.railway.app) · [Get the add-on](https://gethalley.up.railway.app/addon) · [Fix a payment](https://gethalley.up.railway.app/fix) · [Check your account](https://gethalley.up.railway.app/account) · [Break it in secret](https://gethalley.up.railway.app/break) · [Watch the walkthrough (8 min)](https://youtu.be/EMei7cFGeoE) · [Short film](https://x.com/Darkfall_x/status/2137573129040081157)

[![Get a fair price, or keep your money. A hand of real swaps that lost money, and the largest lost $21.28](docs/pictures/home.webp)](https://gethalley.up.railway.app)

</div>

## Our price came 12 seconds before the loss

On 30 December 2026, two things happened on Stellar:

| Time (UTC) | |
|---|---|
| **06:30:02** | [Halley wrote its price](https://stellar.expert/explorer/testnet/tx/d8a9d4eb8a33ad67d6f61fbf5c87682cd4ee02aaec30a4ad8d0423f1a48ab712) on the test network. By that price, 196.64 digital dollars should bring at least 184.06 digital euros |
| **06:30:14** | [Somebody swapped exactly that](https://stellar.expert/explorer/public/tx/0efabdb6e1eb821b423578260d1c8c98a62195aafbe85d6dd4d01179de9c593f) at Soroswap, with real money. They got 180.04 euros, and **lost $5.88** |

We ran that swap again on the test network, with Halley's minimum in it. [Stellar cancelled it](https://stellar.expert/explorer/testnet/tx/f95714b6336212d62fbe416665fd24ba03351dbe8a670a5ca20e2ca22d03cfed), and the dollars stayed.

### The same account had lost more

On 24 December, it swapped 383.81 digital euros for digital dollars. [The pool paid $388.35](https://stellar.expert/explorer/public/tx/63f6a405df8d59937b33b7ef613c71f753fb83422da3de7178669c6d2d8431d0). On Stellar's own exchange, in those same minutes, the euros were worth $409.63.

**They got $21.28 less than the euros were worth, 5% of the payment, and it still passed their minimum.** In the same few seconds, [another account](https://stellar.expert/explorer/public/tx/6c1a3a9104d4b2256652fc5c9fb8daf8f8672c4fcc7ce10ce358508cdabfbc8b) bought most of those euros and sold them for $18.68 more.

These swaps are not ours. We found them because Halley reads the real swaps on two Stellar exchanges and compares each price with Stellar's own. In [the week we kept](evidence/swaps/2026-12-28-week.json) it checked 1,709, and 15 of them lost at least 0.5% and ten cents. [See this week's](https://gethalley.up.railway.app/swaps).

Between 8 October and 29 December that account made 322 swaps, and **47 of them lost at least 0.5% and ten cents, $210.94 together** ([the record](evidence/swaps/2026-12-29-one-account.json)). [See it live](https://gethalley.up.railway.app/account/63f6a405df8d59937b33b7ef613c71f753fb83422da3de7178669c6d2d8431d0), or [check your own account](https://gethalley.up.railway.app/account). It only reads: no wallet and no key.

### Their minimum didn't stop it

They had one: 387.19. It was the pool's own offer, less 0.3%. So the pool that paid badly also set the bar. In 14 of that week's 15 losses, the minimum was made in the same way.

**A minimum is only as good as the price behind it.** Halley takes its price from outside the pool, and puts it into the payment: 407.58 in place of 387.19.

## Fix a payment before you sign it

```js
import { Halley } from 'halley-sdk'

const halley = new Halley('https://gethalley.up.railway.app')
const { transaction, answer, why } = await halley.protect(unsigned)
if (answer === 'cannot tell') throw new Error(why) // no fresh price, so nothing was changed: don't sign yet
// Sign `transaction` in place of the one you had.
```

Halley changes one number, the least that you accept. Everything else stays the same, byte for byte. The payment never leaves your app: Halley only sends a price. When it has no fresh price, it changes nothing and says so, and the third line stops your app before anybody signs. [Try it in your browser](https://gethalley.up.railway.app/fix), with a payment of your own or with the real one.

### Thirty real swaps, run again

We took every swap at Soroswap that lost money in a week, 15 of them, and 15 fair ones. Then we ran them again on Stellar's test network with the same amounts in the pool, once as they were and once with the minimum that Halley sets today.

| Real swaps | As they were | With Halley's minimum |
|---|---|---|
| **15 that lost money**, $40.94 together | Paid the same bad amount as in real life, to the last digit | **12 cancelled by Stellar. They were $39.51 of the $40.94** |
| **15 fair ones** | Went through in real life | **15 of 15 went through, and paid the same** |

The three that went through lost $1.43 together. Stellar's own price alone would stop them too, and [we ran that as well: 15 of 15](docs/proof.md#the-lower-of-two-prices). But that week it would also have turned away 41 fair swaps, and Halley's rule 5. A loss here is what the same money was bringing on Stellar's own exchange in those minutes, less what arrived.

Fourteen of the 15 losses came from one account. We also checked older swaps, back to September: with those it is 120 losses of ten accounts, and [here is what Halley does with each kind](docs/proof.md#who-lost-and-where). The fair ones are those with the lowest transaction numbers, so nobody could choose them. [All thirty, with their transactions](evidence/swaps/thirty.json). Ask Stellar yourself: `node apps/cli/src/thirty.ts --verify`.

### From dollars to euros

This is the way a company with digital dollars pays people in euros. We took the 15 such swaps at Soroswap from 23 to 30 December, and ran the 11 that we could rebuild exactly again on the test network. The other four were fair. With Halley's minimum, the one that lost $5.88 was cancelled. The ten fair ones went through, and paid the same. [All 11](evidence/swaps/dollars-to-euros.json), or ask Stellar: `node apps/cli/src/euros.ts --verify`.

### In your browser, on the sites you already use

[**The add-on**](apps/addon) does it by itself. Press Swap on Soroswap or Aquarius, and your wallet opens with the fair minimum already in the payment. The site doesn't have to change anything, and neither does the wallet.

[![Soroswap's test site says that something went wrong. Beside it, Halley says why: 93.18 XLM, or nothing](docs/pictures/addon.webp)](https://gethalley.up.railway.app/addon)

We pressed Swap on Soroswap's own test site, with test money. Its pool offered 26.84 lumens for 10 dollars that were worth about 91. [Without Halley the swap went through](https://stellar.expert/explorer/testnet/tx/02229e50c805b57961f2e25a7567ec10b901fe779e84869aa01d1a16d98bf64b). [With Halley it was cancelled](https://stellar.expert/explorer/testnet/tx/cabeaedb687a1554613de0e6f516374618c3a8681cda414238db2b52aac91aae), and the dollars stayed. The picture is from the next day, when we pressed it again and it was [cancelled again](https://stellar.expert/explorer/testnet/tx/f01c59669fb39549cd17e0a8058c67f383714b9ed4b99e8abc13a866e3a411bb). On Aquarius's test site it asked for 2.04 euros where the site accepted 0.30, and [Stellar cancelled that one too](https://stellar.expert/explorer/testnet/tx/ebf5e47760e820c5a3383e2c74ef74a3ab6ba3a12977ea12432fbe69134938e9).

[Press Swap yourself, with nothing to install](https://gethalley.up.railway.app/addon), or [get it](apps/addon/README.md) for Chrome, Edge or Brave. It holds no key, and your payment never leaves your browser.

### In a real wallet

<img src="docs/pictures/wallet.webp" width="300" align="right" alt="The wallet's signing screen: the app asks for 387.19, it is worth 409.63, ask for at least 407.58">

[We put it on the signing screen](examples/varial) of a copy of Varial, the Stellar wallet that used to be called Freighter. It shows what the app asks for, what your money is worth right now, and one switch.

[GitHub builds that wallet](https://github.com/darkfallX/halley/actions/workflows/wallet.yml) and signs swaps in a real browser. The signature is on 407.58.

A warning alone can be clicked away. On 12 March 2026, somebody [swapped about $50 million](https://www.theblock.co/news/defi/2026-03-12-crypto-whale-loses-nearly-50-million-swapping-usdt-for-aave-393466) on another network and got coins worth about $36,000. The screen had warned them, and they went on. A minimum inside the payment holds whatever anybody clicks.

<br clear="right">

### Offered to the teams who build the swaps

An app that uses Soroswap's own toolkit can only set its minimum from the pool's offer. [We wrote the missing option and proposed it to Soroswap](https://github.com/soroswap/sdk/pull/17), with 6 tests: the app names the least it accepts, and hears before anybody signs if the pool pays less.

Two more builders got something they can use: [a market price beside the rate being signed](https://github.com/SmtDcs/crossflow/pull/1) for CrossFlow, and [a test of Corridor's price limit on 1,777 real swaps](https://github.com/LORDS-001/Corridor/issues/1). All three are open proposals.

### Our price is on record first

Every minute, Halley writes its price on Stellar's test network. Every real swap that comes after it marks that price: would we have cancelled it, and did it lose? [See the marks](https://gethalley.up.railway.app/swaps#marks), right and wrong ones, or check them against Stellar with `pnpm orbit marks --server https://gethalley.up.railway.app`.

That record has already made Halley better. Its first hours showed that euros are a little cheaper on Stellar than outside, so a fair price is now [the lower of the two](docs/proof.md#the-lower-of-two-prices). We tried that on 9,291 real swaps first: it catches the same losses as the outside price alone, and turns away 46% fewer fair ones.

## Judging? Start here

No wallet, account or key.

1. **[Press Swap](https://gethalley.up.railway.app/addon)** on a practice exchange, without Halley and with it. It is the real swap of 24 December, at the price of this minute.
2. **[Break it in secret](https://gethalley.up.railway.app/break).** You get your own copy of the test route. Change one thing, or nothing. Halley has to say what you changed, and where.
3. **[Check a real account](https://gethalley.up.railway.app/account/63f6a405df8d59937b33b7ef613c71f753fb83422da3de7178669c6d2d8431d0).** What its own swaps lost, each with a link to Stellar. Paste any other account there.
4. **[Watch the swap of 24 December again](https://gethalley.up.railway.app/break/ad416415-8445-4073-bc17-96698573582a)**, with Soroswap's own code. It paid the same, to the last digit. Halley refused it.
5. **Check us from your own computer.** This needs only Node 22.18 and nothing to install:

```sh
git clone https://github.com/darkfallX/halley
cd halley
node exam.mjs --recheck evidence/exam/every-break.json
```

| What you score | One link |
|---|---|
| **Working product** | [The add-on](https://gethalley.up.railway.app/addon) works on sites that are not ours. And [the public dollar](https://gethalley.up.railway.app/fly) goes out every five minutes: in [one 24-hour run, 25 to 26 December](docs/first-public-day.md), all 288 came home |
| **Innovation** | [The minimum comes from outside the pool](packages/sdk/src/minimum.ts), and goes into the payment itself. And [a contract asks whether the dollar came home](contracts/orbit-consumer/src/lib.rs) before it trades |
| **Market fit** | [Thirty real swaps, run again](evidence/swaps/thirty.json), and [what any account's own swaps lost](https://gethalley.up.railway.app/account) |
| **Code quality** | [Every claim, and the tests that hold it](docs/checks.md). It [starts from nothing on three systems](docs/fresh-copies) |

## How it stops a loss

```mermaid
flowchart TD
  P[Your payment] --> Q{Is the price fair?}
  Q -->|no| W[Wait, and here is why]
  Q -->|yes| S[Swap] --> C{Did the right amount arrive?}
  C -->|yes| D[Paid]
  C -->|no| U[Undone. You keep your money]
  H((One test dollar, every 5 minutes)) --> R[(Did it come home?)] --> Q
```

1. **Before.** Halley compares prices from outside the pool, and writes the fair one into your payment as the least you accept.
2. **During.** [The guard](contracts/orbit-guard/src/lib.rs) counts what arrived, inside the same transaction. If it is too little, Stellar undoes the whole swap. We made a test pool that promised 99.40 and paid 74.55: [without the guard the money was gone](https://stellar.expert/explorer/testnet/tx/e8c0ba1b711b029793e1ab463e644ed81642b9f87f2fe9a2fe65e9ae5f11252b), [with it the payer kept everything](https://stellar.expert/explorer/testnet/tx/46e873a31b64db8499e79765f26375b45d12ef69b795f89879151647f4ffffe6).
3. **Always.** One test dollar goes round the test route. When it stops, Halley names the place that broke and writes it on Stellar, where [other contracts can read it](contracts/orbit-registry/src/lib.rs).

Every hour, another test dollar takes [the Full Orbit](docs/proof.md#one-long-trip-over-the-bridge-and-back): Stellar's exchange, Soroswap or Aquarius, Blend, and Circle's bridge to another network and back. On 29 December our guard [turned Aquarius down on the way out and traded there on the way home](docs/proof.md#our-guard-on-aquarius).

## Who it is for

A company that holds digital dollars and pays people in euros. It can [paste its account](https://gethalley.up.railway.app/account) and see in seconds what its own swaps lost. From then on it keeps its wallet and the way it sends money. The engineer who builds the swap adds one call before it is signed.

The size of the payment decides what a mistake costs. On 28 December, turning 1,000 dollars into euros [would have lost $109 on one exchange](evidence/mainnet/2026-12-28-send-go.json), and nothing on the one beside it. [See what it is now](https://gethalley.up.railway.app/swaps#losses).

## Ask before you pay

No swap yet? Ask which place pays a fair price for your amount right now, or whether to wait.

```sh
curl "https://gethalley.up.railway.app/v1/send?from=USDC&to=EURC&amount=1000"
```

```js
import { Halley, mayPay } from 'halley-sdk'

const halley = new Halley('https://gethalley.up.railway.app')
const answer = await mayPay(halley, { from: 'USDC', to: 'EURC', amount: '1000' })

if (answer.pay) console.log(answer.place, answer.atLeast)
else console.log('Not now.', answer.why)
```

It answers for the real network and sends nothing. No key needed. [Install it, fix a payment, use it from a contract, or get signed alerts](docs/use-it.md).

## The proof

| What we did | Result |
|---|---|
| [Thirty real swaps, run again with Halley's minimum](evidence/swaps/thirty.json) | $39.51 of $40.94 in losses stopped, 15 of 15 fair ones paid |
| [Eleven of a week's 15 dollars-to-euros swaps, run again](evidence/swaps/dollars-to-euros.json) | The one that lost was cancelled, 10 of 10 fair ones paid |
| [One round of each secret break](evidence/exam/every-break.json) | 13 of 13 right |
| [65 rounds, announced before we ran them](evidence/exam/README.md) | 56 right, none wrong, 9 never finished |
| [Three real incidents of 2026, played back](https://gethalley.up.railway.app/incidents) | In February, a stop 10 minutes before the first bad loan |
| [Small mistakes planted in our own code](docs/planted-mistakes.md) | Our tests caught 1,588 of 1,590 |

[Contracts, transactions, and how to check each one](docs/proof.md).

## Run it yourself

You need git and [Node](https://nodejs.org) 22.18 or newer. No key and no settings.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm demo
```

It opens http://127.0.0.1:8787. On the first start Halley makes its own accounts, pools and contracts on the test network, so give the first dollar a few minutes. In a second terminal:

```sh
pnpm orbit experiment --scenario real-swap    # the swap of 24 December, against your own copy
pnpm orbit swaps                              # the real swaps of the last seven days
pnpm orbit swaps G...                         # what one account's own swaps lost
pnpm orbit swaps verify                       # look our real swap up on Stellar yourself
node apps/cli/src/thirty.ts --verify          # look up all thirty
node apps/cli/src/euros.ts --verify           # and the 11 from dollars to euros
pnpm check --quick                            # every test and every claim
```

<details>
<summary><b>If something does not start</b></summary>

- `pnpm run doctor` looks at your Node version, the port, the disk and the connection to Stellar, and says what to do.
- Port 8787 is taken: `PORT=8790 pnpm demo`, or in PowerShell `$env:PORT=8790; pnpm demo`.
- `corepack` is not there: `npm install -g pnpm@10`.
- With Docker: `docker build -t halley . && docker run -p 8787:8787 halley`.

</details>

Halley moves test money only. The real network is read, never written to.

[Tour with pictures](docs/tour.md) · [What works, piece by piece](docs/what-works.md) · [Everything we measured](docs/evidence-register.md) · [Commands and layout](docs/commands.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [What changed](CHANGELOG.md)

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail). [MIT licence](LICENSE).
