<div align="center">

# Halley

### Get a fair price, or keep your money.

**Somebody swapped digital euros worth $409.63 on Stellar, and got $388.35.<br>Their price protection let it through.**

That protection is one number: the least you accept. Theirs came from the same pool that paid them badly.<br>Halley finds the real price somewhere else, and puts that into your swap.<br>If less would arrive, Stellar cancels it.

**Halley writes its price on Stellar before anybody trades. Then real swaps test it.**<br>Anyone can [check the answers](#our-price-came-12-seconds-before-a-loss) on Stellar.

[**Try a swap**](https://gethalley.up.railway.app/addon) · [See the proof](#the-proof) · [Judging? Start here](#judging-start-here) · [Open Halley](https://gethalley.up.railway.app)

[![Get a fair price, or keep your money. A hand of real swaps that lost money, and the largest lost $21.28](docs/pictures/home.webp)](https://gethalley.up.railway.app)

[![Checks](https://github.com/darkfallX/halley/actions/workflows/checks.yml/badge.svg)](https://github.com/darkfallX/halley/actions/workflows/checks.yml)
[![Exam](https://github.com/darkfallX/halley/actions/workflows/exam.yml/badge.svg)](https://github.com/darkfallX/halley/actions/workflows/exam.yml)
[![MIT](https://img.shields.io/badge/licence-MIT-0a0d14)](LICENSE)

[Watch the walkthrough (9½ min)](https://youtu.be/Gxdgwac6cBU) · [Short film (1 min)](https://x.com/Darkfall_x/status/2138618819275067804) · [Tour with pictures](docs/tour.md) · [Halley on X](https://x.com/flyhalley)

</div>

## The problem: $21.28, gone in one swap

This happened on Stellar on 24 December 2026, with real money:

| | |
|---|---|
| They paid | 383.81 digital euros |
| Worth at that moment, on Stellar's own exchange | $409.63 |
| [What the pool at Soroswap gave them](https://stellar.expert/explorer/public/tx/63f6a405df8d59937b33b7ef613c71f753fb83422da3de7178669c6d2d8431d0) | $388.35 |
| **Lost** | **$21.28, or 5%** |

In the same few seconds, [another account](https://stellar.expert/explorer/public/tx/6c1a3a9104d4b2256652fc5c9fb8daf8f8672c4fcc7ce10ce358508cdabfbc8b) bought most of those euros and sold them for $18.68 more.

It was not one bad day. Between 8 October and 29 December the same account made 322 swaps, and **47 of them lost at least 0.5% and ten cents, $210.94 together** ([the record](evidence/swaps/2026-12-29-one-account.json)).

These swaps are other people's. Halley found them by reading the real swaps on two Stellar exchanges: in [the week we kept](evidence/swaps/2026-12-28-week.json) it checked 1,709, and 15 lost at least that much. [See this week's](https://gethalley.up.railway.app/swaps), or [check your own account](https://gethalley.up.railway.app/account). It needs no wallet and no key.

## Why their protection failed

They had set a minimum: 387.19. But it was the pool's own offer, less 0.3%. **The pool that paid badly had also set the bar.** In that week, 14 of the 15 losses had a minimum made in the same way.

A warning is not enough either. On 12 March 2026, somebody [swapped about $50 million](https://www.theblock.co/news/defi/2026-03-12-crypto-whale-loses-nearly-50-million-swapping-usdt-for-aave-393466) on another network and got coins worth about $36,000. The screen had warned them, and they went on.

## How Halley protects a swap

1. **It finds the real price,** outside the pool you are about to use.
2. **It changes one number in your payment,** the least you accept. For that swap: 407.58 in place of 387.19.
3. **Stellar does the rest.** If less would arrive, the whole swap is cancelled and your money stays.

Halley never holds your money or your key.

## Our price came 12 seconds before a loss

On 30 December 2026, two things happened on Stellar:

| Time (UTC) | |
|---|---|
| **06:30:02** | [Halley wrote its price](https://stellar.expert/explorer/testnet/tx/d8a9d4eb8a33ad67d6f61fbf5c87682cd4ee02aaec30a4ad8d0423f1a48ab712) on the test network. By that price, 196.64 digital dollars should bring at least 184.06 digital euros |
| **06:30:14** | [Somebody swapped exactly that](https://stellar.expert/explorer/public/tx/0efabdb6e1eb821b423578260d1c8c98a62195aafbe85d6dd4d01179de9c593f) at Soroswap, with real money. They got 180.04 euros, and **lost $5.88**. It was the account from 24 December again |

We ran that swap again on the test network, with Halley's minimum in it. [Stellar cancelled it](https://stellar.expert/explorer/testnet/tx/f95714b6336212d62fbe416665fd24ba03351dbe8a670a5ca20e2ca22d03cfed), and the dollars stayed.

**It kept happening.** On 30 and 31 December, six real swaps from dollars to euros at Soroswap lost $15.71 together, that $5.88 among them. Before each one, Halley's price was already on Stellar's test network, and by that price the answer was no. All six came from that one account, and it is not ours. [Each swap, and the price before it](docs/proof.md#six-losses-from-dollars-to-euros).

**And after the no?** A fair price was still to be had. For each of the six we looked up the next payment of at least that size on Stellar's own exchange, 10 minutes to 4 hours later. Every time, its price was better than Halley's minimum. At those prices the six would have brought 14.57 euros more together, and the fees change that by cents. Those payments are other people's. [Each one, with both transactions](docs/proof.md#after-a-no).

Halley writes its price there every minute, and every real swap that comes after it marks that price. [See the marks](https://gethalley.up.railway.app/swaps#marks), right and wrong ones.

**When Halley says no to a fair swap.** By 1 January, [real swaps had marked today's rule 795 times](evidence/swaps/2027-01-01-marks.json). It would have stopped 8 of the 9 losses, and refused 6 of the 786 fair ones. On [9,291 earlier swaps](docs/proof.md#the-lower-of-two-prices) it would have refused 4% of the fair ones. A wrong no costs a tiny network fee and another try, and the money stays. A bad swap that goes through is gone for good. After a no, [ask which place pays a fair price right now](https://gethalley.up.railway.app/size?from=USDC&to=EURC&amount=1000).

## Use it in three places

### In your browser

[**The add-on**](apps/addon) works on Soroswap and Aquarius as they are. Press Swap, and your wallet opens with the fair minimum already in the payment. If there is no fresh price, your swap waits and Halley asks you: cancel, or go on without it.

[![Soroswap's test site says that something went wrong. Beside it, Halley says why: 93.18 XLM, or nothing. Below, what Stellar recorded: cancelled, and the 10 dollars stayed](docs/pictures/addon.webp)](https://gethalley.up.railway.app/addon)

This is Soroswap's own test site, with test money. The site would have accepted 26.85 lumens for 10 dollars that were worth 93.64. Halley asked for 93.18, and [Stellar cancelled it](https://stellar.expert/explorer/testnet/tx/f01c59669fb39549cd17e0a8058c67f383714b9ed4b99e8abc13a866e3a411bb). The day before, we pressed Swap there [without Halley: it went through](https://stellar.expert/explorer/testnet/tx/02229e50c805b57961f2e25a7567ec10b901fe779e84869aa01d1a16d98bf64b). On [Aquarius's test site](docs/proof.md#the-add-on-on-the-exchanges-own-sites) Halley stopped a bad one too.

[Try it with nothing to install](https://gethalley.up.railway.app/addon), or [get it](apps/addon/README.md) for Chrome, Edge or Brave.

### In your app

```js
import { Halley } from 'halley-sdk'

const halley = new Halley('https://gethalley.up.railway.app')
const { transaction, answer, why } = await halley.protect(unsigned)
// No fresh price? Then nothing was changed. Don't sign yet.
if (answer === 'cannot tell') throw new Error(why)
// Sign `transaction` in place of the one you had.
```

Everything else in the payment stays the same, byte for byte, and it never leaves your app: Halley only sends a price. [Install it](docs/use-it.md), or [fix a payment by hand](https://gethalley.up.railway.app/fix).

### In a wallet

[We put it on the signing screen](examples/varial) of a copy of Varial, the Stellar wallet that used to be called Freighter. It shows what the app asks for, what your money is worth right now, and one switch.

[GitHub builds that wallet](https://github.com/darkfallX/halley/actions/workflows/wallet.yml) and signs swaps in a real browser. The signature is on 407.58.

<p align="center"><img src="docs/pictures/wallet.webp" width="260" alt="The wallet's signing screen: the app asks for 387.19, it is worth 409.63, ask for at least 407.58"></p>

## The proof

### Thirty real swaps, run again

We took every swap at Soroswap that lost money in a week, 15 of them, and 15 fair ones. Then we ran them again on Stellar's test network with the same amounts in the pool.

| Real swaps | As they were | With Halley's minimum |
|---|---|---|
| **15 that lost money**, $40.94 together | Paid the same bad amount as in real life, to the last digit | **12 cancelled by Stellar. They were $39.51 of the $40.94** |
| **15 fair ones** | Went through in real life | **15 of 15 went through, and paid the same** |

For the swap of 24 December the minimum here is 407.92, and 407.58 further up. Both are right: [one price is from the minutes before the swap, the other from the minutes of the swap itself](docs/proof.md#40758-and-40792).
The three that went through lost $1.43 together. A stricter rule [stops those too](docs/proof.md#the-lower-of-two-prices), but that week it would have turned away 41 fair swaps, and Halley's rule 5. Fourteen of the 15 losses came from one account, so we also looked at older swaps, and found 120 losses of ten accounts. **For seven of the ten, Halley would have stopped at least one.** Most of the money, 94% of what would have stayed, is still that one account's. [Who lost, and where](docs/proof.md#who-lost-and-where).

### We found a fault in Stellar's own library

On 25 December, a reply from Stellar broke off halfway, and our test dollars [froze in mid-trip](docs/first-long-run.md#the-next-one-frozen-after-20-hours). We wanted to know why, so we kept digging, and found a fault in the JavaScript library that Stellar gives to every app builder: when the reply to a payment is cut off, one call says nothing went wrong and hands back an empty answer. The payment may have gone through, and the app can't tell.

[We reported it to Stellar's team](https://github.com/stellar/js-stellar-sdk/issues/1987), with a test that anyone can run. [Halley already guards against it](packages/stellar/src/patient.ts).

### And the rest

| What we did | Result |
|---|---|
| [Eleven of a week's 15 dollars-to-euros swaps, run again](evidence/swaps/dollars-to-euros.json) | The one that lost was cancelled, 10 of 10 fair ones paid |
| [One round of each secret break](evidence/exam/every-break.json) | 13 of 13 right |
| [65 rounds, announced before we ran them](evidence/exam/README.md) | 56 right, none wrong, 9 never finished |
| [One day of the public dollar, 25 to 26 December](docs/first-public-day.md) | 288 of 288 came home |
| [Three real incidents of 2026, played back](https://gethalley.up.railway.app/incidents) | In February, a stop 10 minutes before the first bad loan |
| [Small mistakes planted in our own code](docs/planted-mistakes.md) | Our tests caught 1,588 of 1,590 |

[Contracts, transactions, and how to check each one](docs/proof.md). [All thirty swaps, with their transactions](evidence/swaps/thirty.json).

## Who it is for

**A company that holds digital dollars and pays people in euros.** It can [paste its account](https://gethalley.up.railway.app/account) and see in seconds what its own swaps lost. Then its engineer adds one call before a swap is signed. The wallet and the way it sends money stay the same.

The larger the payment, the more a mistake costs. On 28 December, turning 1,000 dollars into euros [would have lost $109 on one exchange](evidence/mainnet/2026-12-28-send-go.json), and nothing on the one beside it. [See what it is now](https://gethalley.up.railway.app/swaps#losses).

**Teams that build swaps and wallets.** We proposed the missing option [to Soroswap's own toolkit](https://github.com/soroswap/sdk/pull/17), with 6 tests, [a market price beside the rate being signed](https://github.com/SmtDcs/crossflow/pull/1) to CrossFlow, and [a test of its price limit on 1,777 real swaps](https://github.com/LORDS-001/Corridor/issues/1) to Corridor. All three are open proposals.

## What makes it different

**One dollar, in permanent orbit around Stellar. If it stops, you know exactly where.**

A price can look right while the money does not arrive. So every five minutes [a test dollar really makes the trip](https://gethalley.up.railway.app/fly): out through one pool, home through another. When it does not come home, Halley names the place that broke and writes it on Stellar.

- **[Tested in the open](#our-price-came-12-seconds-before-a-loss).** Our price is on Stellar first, every minute. Real swaps mark it afterwards, and nobody can change that price any more, not even us.
- **[Break it in secret](https://gethalley.up.railway.app/break).** Take your own copy of the route and change one thing, or nothing. Halley has to say what you changed, and where.
- **[Other contracts can ask](contracts/orbit-consumer/src/lib.rs)** whether the dollar came home, before they trade.
- **[The minimum comes from outside the pool](packages/sdk/src/minimum.ts),** and sits inside the payment, where Stellar enforces it.
- **[The lower of two prices](docs/proof.md#the-lower-of-two-prices).** We compared rules on 9,291 real swaps. This one catches the same losses as the outside price alone, and turns away 46% fewer fair swaps.

## Judging? Start here

No wallet, account or key.

1. **[Press Swap](https://gethalley.up.railway.app/addon)** on a practice exchange, without Halley and with it. It is the real swap of 24 December, at today's price.
2. **[Break it in secret](https://gethalley.up.railway.app/break),** and see whether Halley finds it.
3. **[Check a real account](https://gethalley.up.railway.app/account/63f6a405df8d59937b33b7ef613c71f753fb83422da3de7178669c6d2d8431d0).** What its own swaps lost, each with a link to Stellar.
4. **[Watch the swap of 24 December again](https://gethalley.up.railway.app/break/ad416415-8445-4073-bc17-96698573582a)**, with Soroswap's own code. It paid the same, to the last digit. Halley refused it.
5. **Check us from your own computer.** This needs only Node 22.18 and nothing to install:

```sh
git clone https://github.com/darkfallX/halley
cd halley
node exam.mjs --recheck evidence/exam/every-break.json
```

| What you score | One link |
|---|---|
| **Working product** | [The add-on](https://gethalley.up.railway.app/addon), on sites that are not ours |
| **Innovation** | [What makes it different](#what-makes-it-different) |
| **Market fit** | [Thirty real swaps, run again](evidence/swaps/thirty.json), and [what any account's own swaps lost](https://gethalley.up.railway.app/account) |
| **Code quality** | [Every claim, and the tests that hold it](docs/checks.md). It [starts from nothing on three systems](docs/fresh-copies). Our testing also [found a fault in Stellar's own library](https://github.com/stellar/js-stellar-sdk/issues/1987) |

## How it is built

```mermaid
flowchart TD
  P[Your payment] --> Q{Is the price fair?}
  Q -->|no| W[Wait, and here is why]
  Q -->|yes| S[Swap] --> C{Did the right amount arrive?}
  C -->|yes| D[Paid]
  C -->|no| U[Undone. You keep your money]
  H((One test dollar, every 5 minutes)) --> R[(Did it come home?)] --> Q
```

**The fair minimum works alone.** It is all that the add-on and the one call in your app need. Our contracts and the orbiting dollar are extra, for teams that want their own contracts to check as well.

| Part | What it does |
|---|---|
| [`packages/sdk`](packages/sdk) | Reads an unsigned payment, raises its minimum, and changes nothing else |
| [`contracts/orbit-guard`](contracts/orbit-guard/src/lib.rs) | Counts what arrived, inside the same transaction. If it is too little, the whole swap is undone |
| [`contracts/orbit-registry`](contracts/orbit-registry/src/lib.rs) | Keeps whether the dollar came home, for other contracts to read. A lap counts only once several reporters sign the same statement |
| [`contracts/receipt-notary`](contracts/receipt-notary/src/lib.rs) | Stamps a receipt after checking a quantum-safe signature |
| [`packages/mirror`](packages/mirror) | Reads the real network. It cannot sign or send |
| [`apps`](apps) | The website, its server, the add-on and the command line |

**The guard at work:** we made a test pool that promised 99.40 and paid 74.55. [Without the guard the money was gone](https://stellar.expert/explorer/testnet/tx/e8c0ba1b711b029793e1ab463e644ed81642b9f87f2fe9a2fe65e9ae5f11252b). [With it the payer kept everything](https://stellar.expert/explorer/testnet/tx/46e873a31b64db8499e79765f26375b45d12ef69b795f89879151647f4ffffe6).

**The long way round:** every hour, another test dollar takes [the Full Orbit](docs/proof.md#one-long-trip-over-the-bridge-and-back): Stellar's exchange, Soroswap or Aquarius, Blend, and Circle's bridge to another network and back.

**No swap yet?** Ask which place pays a fair price for your amount right now. It answers for the real network and sends nothing:

```sh
curl "https://gethalley.up.railway.app/v1/send?from=USDC&to=EURC&amount=1000"
```

[Every way to use it: the client, a contract, signed alerts](docs/use-it.md).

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
node apps/cli/src/thirty.ts --verify          # look up all thirty, and why each was cancelled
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

[What works, piece by piece](docs/what-works.md) · [Everything we measured](docs/evidence-register.md) · [Commands and layout](docs/commands.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [What changed](CHANGELOG.md)

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail). [MIT licence](LICENSE).
