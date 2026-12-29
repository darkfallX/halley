<div align="center">

# Halley

**One dollar, in permanent orbit around Stellar. If it stops, you know exactly where.**

Halley checks the price before your money moves, and undoes the swap if the wrong amount arrives.

[![Checks](https://github.com/darkfallX/halley/actions/workflows/checks.yml/badge.svg)](https://github.com/darkfallX/halley/actions/workflows/checks.yml)
[![Exam](https://github.com/darkfallX/halley/actions/workflows/exam.yml/badge.svg)](https://github.com/darkfallX/halley/actions/workflows/exam.yml)
[![MIT](https://img.shields.io/badge/licence-MIT-0a0d14)](LICENSE)

[**Open Halley**](https://orbitapi-production-374bf4ee.up.railway.app) · [Check your account](https://orbitapi-production-374bf4ee.up.railway.app/account) · [This week's real swaps](https://orbitapi-production-374bf4ee.up.railway.app/swaps) · [Break it in secret](https://orbitapi-production-374bf4ee.up.railway.app/break) · [Watch the walkthrough (8 min)](https://youtu.be/EMei7cFGeoE) · [Short film](https://x.com/Darkfall_x/status/2137573129040081157)

[![A real swap of 24 December. The ring is broken, and $21.28 is gone](docs/pictures/real.webp)](https://orbitapi-production-374bf4ee.up.railway.app/#real)

</div>

## This really happened

On 24 December 2026, somebody on Stellar swapped 383.81 digital euros for digital dollars. [The pool paid $388.35](https://stellar.expert/explorer/public/tx/63f6a405df8d59937b33b7ef613c71f753fb83422da3de7178669c6d2d8431d0). On Stellar's own exchange, in those same minutes, the euros were worth $409.63.

**$21.28 was gone, 5% of the payment, and the swap went through all the same.** In the same few seconds, [another account](https://stellar.expert/explorer/public/tx/6c1a3a9104d4b2256652fc5c9fb8daf8f8672c4fcc7ce10ce358508cdabfbc8b) bought most of those euros and sold them for $18.68 more.

That swap was not ours. We found it because Halley reads the real swaps on two Stellar exchanges and compares each price with Stellar's own. In [the week we kept](evidence/swaps/2026-12-28-week.json) it checked 1,709, and 15 of them lost 0.5% or more. [See this week's](https://orbitapi-production-374bf4ee.up.railway.app/swaps).

The account behind that swap lost more than once. Between 8 October and 29 December it made 322 swaps, and **47 of them lost 0.5% or more, $210.94 together** ([the record](evidence/swaps/2026-12-29-one-account.json)). [See it live](https://orbitapi-production-374bf4ee.up.railway.app/account/63f6a405df8d59937b33b7ef613c71f753fb83422da3de7178669c6d2d8431d0), or [check your own account](https://orbitapi-production-374bf4ee.up.railway.app/account). It only reads: no wallet and no key.

### Wouldn't a minimum have stopped it?

They had one: 387.19. It was 0.3% below what that same pool paid, so the bad price met it. A minimum is only as good as the price behind it.

Halley takes its price from somewhere else. Its minimum for that swap would have been $407.58, and the swap would have been refused.

## We ran the same swap again

This time on Stellar's test network, with test money. We used Soroswap's own code, the same amounts in the pool and the same 383.81 euros.

| | What happened |
|---|---|
| [As it was](https://stellar.expert/explorer/testnet/tx/ba25f25ceaa287ab453fe477471f1d8ae72e143c7074ab1731ad42bad98fe41a) | The swap went through and paid **388.3502152**, the same as in real life, to the last digit |
| [Through Halley](https://stellar.expert/explorer/testnet/tx/5e7d14ad0b1a29300eb14fd204f625639cc016d08ef8a94462c8e6d0790fc11b) | Refused: it would lose too much. The euros stayed where they were |
| [Halley's second choice](https://stellar.expert/explorer/testnet/tx/c3c2e5c5c30b00a46884d1286109cfec938c4a8bbdffcb7c13991343156f46a5) | The same euros through a better pool, set up at the fair price, brought **408.24** |

[Watch it, step by step](https://orbitapi-production-374bf4ee.up.railway.app/break/ad416415-8445-4073-bc17-96698573582a), or [run it again yourself](https://orbitapi-production-374bf4ee.up.railway.app/break).

## Judging? Start here

No wallet, account or key.

1. **[See the real swap](https://orbitapi-production-374bf4ee.up.railway.app/#real)**, and what Halley did with it.
2. **[Break it in secret](https://orbitapi-production-374bf4ee.up.railway.app/break).** You get your own copy of the test route. Change one thing, or nothing. Halley has to say what you changed, and where.
3. **[Check a real account](https://orbitapi-production-374bf4ee.up.railway.app/account/63f6a405df8d59937b33b7ef613c71f753fb83422da3de7178669c6d2d8431d0).** What its own swaps lost, each with a link to Stellar. Paste any other account there.
4. **[Ask about a real payment](https://orbitapi-production-374bf4ee.up.railway.app/size?from=USDC&to=EURC&amount=1000).** Go, wait, or cannot tell, from live prices.
5. **Check us from your own computer.** This needs only Node 22.18 and nothing to install:

```sh
git clone https://github.com/darkfallX/halley
cd halley
node exam.mjs --recheck evidence/exam/every-break.json
```

| What to look for | Where to look |
|---|---|
| Working product | [The public dollar](https://orbitapi-production-374bf4ee.up.railway.app/fly) goes out every five minutes. In [one 24-hour run](docs/first-public-day.md), all 288 came home |
| Innovation | A dollar that travels ahead of the money, and [a contract that asks whether it came home](contracts/orbit-consumer/src/lib.rs) before it trades |
| Market fit | [The loss above](evidence/swaps/2026-12-24.json), found on the real network and not made by us. [Any payer can see what their own swaps lost](https://orbitapi-production-374bf4ee.up.railway.app/account), and [one question](#use-it-in-your-app) puts the check into a payout program |
| Code quality | [Every claim and the tests that hold it](docs/checks.md), and [starts from nothing on three systems](docs/fresh-copies) |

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

1. **Before.** Halley compares two prices from outside the pool. If you would lose more than your limit, it says no.
2. **During.** [The guard](contracts/orbit-guard/src/lib.rs) counts what arrived, inside the same transaction. If it is too little, Stellar undoes the whole swap. We made a test pool that promised 99.40 and paid 74.55: [without the guard the money was gone](https://stellar.expert/explorer/testnet/tx/e8c0ba1b711b029793e1ab463e644ed81642b9f87f2fe9a2fe65e9ae5f11252b), [with it the payer kept everything](https://stellar.expert/explorer/testnet/tx/46e873a31b64db8499e79765f26375b45d12ef69b795f89879151647f4ffffe6).
3. **Always.** One test dollar goes round the test route. When it stops, Halley names the place that broke and writes it on Stellar, where [other contracts can read it](contracts/orbit-registry/src/lib.rs).

Every hour, another test dollar takes [the Full Orbit](docs/proof.md#one-long-trip-over-the-bridge-and-back): Stellar's exchange, Soroswap, Blend, and Circle's bridge to another network and back.

## Who it is for

A company that holds digital dollars and pays people in euros. It can [paste its account](https://orbitapi-production-374bf4ee.up.railway.app/account) and see in seconds what its own swaps lost. From then on it keeps its wallet and the way it sends money, and asks Halley one question first.

The size of the payment decides what a mistake costs. On 28 December, turning 1,000 dollars into euros [would have lost $109 on one exchange](evidence/mainnet/2026-12-28-send-go.json), and nothing on the one beside it. [See what it is now](https://orbitapi-production-374bf4ee.up.railway.app/swaps#losses).

## Use it in your app

```sh
curl "https://orbitapi-production-374bf4ee.up.railway.app/v1/send?from=USDC&to=EURC&amount=1000"
```

```js
import { Halley, mayPay } from 'halley-sdk'

const halley = new Halley('https://orbitapi-production-374bf4ee.up.railway.app')
const answer = await mayPay(halley, { from: 'USDC', to: 'EURC', amount: '1000' })

if (answer.pay) console.log(answer.place, answer.atLeast)
else console.log('Not now.', answer.why)
```

It answers for the real network and sends nothing. No key needed. [Install it, use it from a contract, or get signed alerts](docs/use-it.md).

## The proof

| What we did | Result |
|---|---|
| [One round of each secret break](evidence/exam/every-break.json) | 13 of 13 right |
| [65 rounds, announced before we ran them](evidence/exam/README.md) | 56 right, none wrong, 9 never finished |
| [Three real incidents of 2026, played back](https://orbitapi-production-374bf4ee.up.railway.app/incidents) | In February, a stop 10 minutes before the first bad loan |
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
