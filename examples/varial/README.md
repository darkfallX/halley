# A fair minimum in a real wallet

[Varial](https://github.com/stellar/freighter) is the Stellar wallet that used to be called Freighter. This folder holds one change to
its public code: when an app asks you to sign a swap, the signing screen shows what your money is worth, and asks for that.

| On the screen | With the swap of 24 December |
|---|---|
| Least the app asks for | 387.19 USDC |
| Worth right now | 409.63 USDC |
| **Ask for at least** | **407.58 USDC** |

If less would arrive, Stellar cancels the swap and the money stays. One switch turns it off.

## Build it

You need git, Node 22 and about ten minutes.

```sh
bash examples/varial/build.sh /tmp/varial
```

Then open `chrome://extensions`, switch on developer mode, choose "Load unpacked", and pick `/tmp/varial/wallet/extension/build`.
Use a new browser profile and a wallet with test money.

## How it works

1. The wallet reads the unsigned payment with [`swapInside`](../../packages/sdk/src/minimum.ts). Anything but a swap is left alone, and
   nothing is asked of anybody.
2. For a swap, it gets one price from Halley (`GET /v1/price`). The payment itself never leaves the wallet.
3. The signing screen sends the wallet's own signer one number: the higher minimum. The signer puts it into the payment again by itself,
   and refuses if anything else would change.
4. No price, or a payment that somebody signed already? Then the wallet signs what the app asked for, and says so.

## What is tested

[GitHub builds the wallet](../../.github/workflows/wallet.yml) from its own code, runs its own tests for the parts that we touched, and
presses the buttons in a real browser:

- a swap at Soroswap, and one on Stellar's own exchange: the signature is on 407.58, and 387.19 is gone
- with the switch off, the signature is on what the app asked for
- with no price, nothing changes
- a plain payment shows nothing and asks for no price

We made this copy ourselves, for Halley. The wallet's own team has not reviewed it. Their code is under the Apache 2.0 licence.
