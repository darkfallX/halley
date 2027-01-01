# Halley in your browser

Swap where you always do. When a site hands a swap to your wallet, this add-on raises the least you accept to what your money is worth
right now. If less would arrive, Stellar cancels the swap and your money stays.

[Try it without installing](https://gethalley.up.railway.app/addon), or get it:

1. Download [halley-addon.zip](https://gethalley.up.railway.app/halley-addon.zip) and unpack it.
2. Open `chrome://extensions` (in Edge `edge://extensions`) and switch on Developer mode.
3. Press "Load unpacked" and choose the folder `halley-addon`.
4. Open your exchange again, and swap.

To build it yourself: `pnpm install`, then `node apps/addon/build.ts`. The folder is `apps/addon/dist/halley-addon`.

## On the exchanges' own sites

On 29 December 2026 we pressed Swap on [Soroswap's test site](https://testnet.soroswap.finance), with test money. Its pool paid 26.84
lumens for 10 dollars that were worth about 91.

| | Least asked for | What happened |
|---|---|---|
| Without Halley | 26.57 XLM | [It went through](https://stellar.expert/explorer/testnet/tx/02229e50c805b57961f2e25a7567ec10b901fe779e84869aa01d1a16d98bf64b): 26.84 XLM for 10 USDC |
| **With Halley** | **91.09 XLM** | [**Cancelled**](https://stellar.expert/explorer/testnet/tx/cabeaedb687a1554613de0e6f516374618c3a8681cda414238db2b52aac91aae): the 10 USDC stayed |
| "Leave my next swap alone" | what the site wrote | [It went through](https://stellar.expert/explorer/testnet/tx/a2c79e181483348840a0506de89b13eeb2602bfce6c99b82d1c0a6476212f344) |
| A swap that was fair already | what the site wrote | [It went through](https://stellar.expert/explorer/testnet/tx/3be9356c96e2eb3eccebefc3b17ef94a32ce810b495b13e7525b0cdb79cfa3a6) |

[Aquarius's test site](https://testnet.aqua.network), the same day: 20 lumens, worth about 2.05 euros.

| | Least asked for | What happened |
|---|---|---|
| **With Halley** | **2.04 EURC** | [**Cancelled**](https://stellar.expert/explorer/testnet/tx/ebf5e47760e820c5a3383e2c74ef74a3ab6ba3a12977ea12432fbe69134938e9): the 20 XLM stayed |
| "Leave my next swap alone" | what the site wrote, 0.30 EURC | [It went through](https://stellar.expert/explorer/testnet/tx/2b7dd2c6324f810cb600d58962ed20fb66f1e83e51ab625c8c5b607791622296): 0.30 EURC |

The signed payments are in [`evidence/swaps/addon.json`](../../evidence/swaps/addon.json). A small stand-in wallet of ours signed
them for a test account. The test with a real wallet is below.

## How it works

1. A site asks a wallet to sign by posting a message in its own page. The add-on stands in between ([`watch.ts`](src/watch.ts)).
2. It reads the payment. Anything but a swap goes on in the same moment, untouched.
3. For a swap it takes the price that it has at hand and writes in the fair minimum. That is
   [the same code](../../packages/sdk/src/minimum.ts) as in our client: it changes the minimum, and nothing else.
4. Your wallet opens as always. You see the payment there, and you sign it, or not.

**No price, or an old one?** The swap waits before it reaches your wallet, and Halley asks you: Cancel, or Continue without Halley. After
Cancel the wallet never opens, and the site hears that you said no.

A payment that somebody signed already goes on untouched: changing it would break their signature.

## What it may do

- **Where it runs:** Soroswap, Aquarius, the wallet's own test page, Halley's page and your own computer. Nowhere else.
- **Which wallets:** Varial, which used to be called Freighter, and LOBSTR.
- **What it reads:** swaps between USDC, EURC and XLM.
- **What it sends:** one question, `GET /v1/price`, while such a page is open. Nothing about you or your payment.
- **What it keeps:** its switch, whether to leave your next swap alone, and how many swaps it checked. On your computer.
- **Keys:** none. It cannot sign and it cannot pay.

It protects you from a bad price. It is no guard against a site that wants to rob you: such a site could go around it. For that, read
what your wallet shows before you sign.

## What is tested

- `pnpm test apps/addon` runs every way we know to get it wrong: no price, an old one, a price that never comes, Cancel and Continue, a
  message that is changed afterwards, a signed payment, and messages that are none of our business.
- [GitHub puts it beside a real wallet](../../.github/workflows/addon.yml): Varial, built from its own code with nothing changed. The
  test presses the wallet's Confirm button and reads what it signed. To run it yourself: `bash apps/addon/check/wallet.sh <empty folder>`.
- LOBSTR gets the same treatment, by the message that its own published package sends. We have not pressed Confirm in LOBSTR itself.
