# Use Halley, and what it uses

## Use it in your app
Ask about a payment with one read-only request. No key needed.

```sh
curl "https://gethalley.up.railway.app/v1/send?from=USDC&to=EURC&amount=1000"
```

The client has no runtime dependencies.

```sh
npm install https://gethalley.up.railway.app/halley-sdk.tgz
```

## Fix a payment before you sign it
Give it the unsigned payment as text (XDR), and sign what comes back.

```js
import { Halley } from 'halley-sdk'

const halley = new Halley('https://gethalley.up.railway.app')
const { transaction, answer, why, minimum, fair } = await halley.protect(unsigned, 0.5) // lose 0.5% at most
if (answer === 'cannot tell') throw new Error(why) // nothing was changed, so don't sign yet
```

| `answer` | What it means | `transaction` |
|---|---|---|
| `raised` | The least was too low. It is now the real price less your limit | A new one, not signed yet |
| `fair already` | The least was high enough | The one you gave |
| `cannot tell` | It is no swap that we can read, or there is no fresh price. `why` says which | The one you gave, **not made safe**. Stop here, or ask the person |

It reads swaps between USDC, EURC and XLM at Soroswap, at Aquarius and on Stellar's own exchange. The payment stays in your app: only `GET /v1/price` is asked, and only for a swap. It never lowers a minimum. [A real wallet with this inside](../examples/varial).

## In a browser, without touching your app
[The add-on](../apps/addon/README.md) does the same between the sites of Soroswap and Aquarius and your wallet, with Varial (once called Freighter) or LOBSTR. It also runs on `http://localhost`, so you can see what it would do to the swaps of the app you are building.

## Ask which place pays a fair price

```js
import { Halley, mayPay } from 'halley-sdk'

const halley = new Halley('https://gethalley.up.railway.app')
const answer = await mayPay(halley, { from: 'USDC', to: 'EURC', amount: '1000' })

if (answer.pay) console.log(answer.place, answer.path, answer.atLeast, answer.contract)
else console.log('Not now.', answer.why)
```

[`mayPay`](../examples/payout/pay.ts) accepts a fresh go for the amount and pair you asked about. The example only prints the result. For a strict-send path payment use `atLeast` as `destMin`. If you see a contract address, check the venue and how it enforces your minimum. A native path payment won’t call that contract.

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

[Our treasury does it](../contracts/orbit-consumer/src/lib.rs), and here it [refuses to trade while the dollar is stuck](https://stellar.expert/explorer/testnet/tx/e55ffda3733df92462fa033d94abdd0495dcb80eed9c6a27e11259a6d5f1053b).

**Be told.** Give Halley an address, and it sends a signed message when a route stops and when it opens again. [A listener in one small file](../examples/alerts/listen.ts).

## Check what an account lost
What an account's own swaps got, next to the real price, for up to 90 days. Read-only. Ask by account, or by the transaction of one of its swaps.

```sh
curl "https://gethalley.up.railway.app/v1/accounts/63f6a405df8d59937b33b7ef613c71f753fb83422da3de7178669c6d2d8431d0/swaps"
```

In the client it is `halley.accountSwaps(account)`. `lost` and `lostInAll` say how many swaps lost at least 0.5% and ten cents, and how much together. `since` and `stopped` say how far back it could read.

## What it uses of Stellar
| | What Halley does with it | On Stellar |
|---|---|---|
| **Soroban contracts** | Eight of our own, in Rust. They trade, refuse, remember and stamp | [Contracts](proof.md#contracts) |
| **Protocol 30, ML-DSA in contracts** | The notary checks a quantum-safe signature on the receipt of your dollar and of every hourly trip | [A stamp](https://stellar.expert/explorer/testnet/tx/cbc3219a5220d18d3e33eb0c8c422f04a0c3be7de053a6d6d8a8ff7405166674) |
| **Stellar's exchange and path payments** | The hourly trip, and every real quote | [What we ask](https://gethalley.up.railway.app/v1/send?from=USDC&to=EURC&amount=1000) |
| **Soroswap** | Our adapter lets the guard trade there | [Refused](https://stellar.expert/explorer/testnet/tx/c30c0464e8581bd0c1cd7116983e9cb6e84dec659204ba522a04d76d570bcea0), [taken](https://stellar.expert/explorer/testnet/tx/0e28d6eca5150269b6bdf53010b8331816b0c6c3961019ca2d267848e3bd3f55) |
| **Blend** | Lends the dollar and takes it back | [Lent](https://stellar.expert/explorer/testnet/tx/dda96d50bc3c3c954c7f5bd1676b8999cd1d26eeb2dfa49b0c806a17465d4123), [back](https://stellar.expert/explorer/testnet/tx/0b6c28510905c16caf2b8b0b4aa72fad550192440cd8177cb9033124c90ba178) |
| **Circle's CCTP** | Over the bridge to Arc, and home | [Left](https://stellar.expert/explorer/testnet/tx/e2b2273706a93792428ede8accc5664a24c2bd0e4553e3e2d65ba579b073ecac), [home](https://stellar.expert/explorer/testnet/tx/6636a163b66dea2ab4cfcd1ff4b5081cb6df4bcba016c43e41a36c6ad05baa19) |
| **Reflector and RedStone** | Two of the price sources for the real network | [What each says](https://gethalley.up.railway.app/size) |

## More it can do
The same check, for other kinds of money.

| | What Halley does with it | On Stellar |
|---|---|---|
| **x402 and MPP** | Programs pay for a signed report, once or on a running tab | [Paid](https://stellar.expert/explorer/testnet/tx/772948faffb073196e848ee8a318552ac8eaaed9cafab23bb42ea896a199267a) |
| **OpenZeppelin's confidential token** | A payment whose amount is hidden, with one chosen reader | [A proof used twice, refused](https://stellar.expert/explorer/testnet/tx/6128d3d85559fd7b2f798590e8ab4568b5810fb21e4b52848e4ab54f2f391434) |
| **Smart accounts** | An agent with a daily limit that its owner can dismiss, and a lost phone replaced | [The limit](https://stellar.expert/explorer/testnet/contract/CC54SNEHMV34MHDLQEYVHJN57RJOO3XNU5VZVGIYIMQNZUYTN6U5EONG) |

[All the trips, each with its signed receipt](what-works.md#the-trips).
