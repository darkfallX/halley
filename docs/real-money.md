# Real money

**Off. Halley has never moved a real coin, and this version cannot.** It has no signer for the real network, and its only connection there can ask questions but not send. What is here is everything up to that point: the lap, the rules, the books and the stops. The same code has flown on Stellar's test network with test money.

## Try it

```
pnpm orbit mainnet status
pnpm orbit mainnet rehearse --no-broadcast
pnpm orbit mainnet rehearse --testnet
pnpm orbit mainnet verify --bundle evidence/real-money/2026-12-24-rehearsal.json
pnpm orbit mainnet verify --bundle evidence/real-money/2026-12-24-testnet.json
```

- The first rehearsal reads the real market and writes the exact payment for one real dollar. It lists every reason why that payment may not fly, tries to send it anyway, and shows what stopped it. It needs no account or key.
- The second one takes two or three minutes. It makes throwaway accounts and flies the same code for real, with a test dollar we issue ourselves and offers we place ourselves. It also crashes on purpose, lets the market fall, and deletes its own books.
- Stellar has no trial run for this kind of payment. So the real-network rehearsal works its amounts out from live offers, and only the test flight shows that the payment itself works.

## The lap

One payment takes a dollar out through XLM and home again. Stellar runs all of it or none of it, so the dollar cannot get stuck halfway. The payment carries the least that must come home. If the market would pay less, Stellar undoes everything and keeps only the network fee.

No limit covers two things: the company behind USDC can freeze it, and whoever gets hold of the key can take the money.

## What has to say yes

| Who or what | What it checks |
|---|---|
| The rules file, `config/mainnet/real-money.json` | Ships switched off, with no people, no account, no route and every limit at zero. A missing or unknown field is an error |
| The approver | Signs the exact rules. Must not be the operator or the paying account |
| The operator | Signs one exact lap, including what was seen in the market. It works once |
| The gate | Amount, loss, fee, money out at once, 24-hour and all-time limits, dates, market, account, clock. Anything unknown counts as a no |
| The books | Set the worst loss aside before anything is signed. A gain never makes up for a loss. Each line carries the fingerprint of the line before it |
| The account on Stellar | Counts its own payments. If the books say something else, nothing flies, so deleted books free nothing |
| The signer | Trusts none of the above. It reads the finished payment itself and checks both signatures and the books again |

Repeating laps also need one single lap that came home first, a wait between laps, and a fixed number of laps.

## What each word means

`reserved`: allowed, and its worst loss is set aside. `signed`: it could be sent. `submitted`: we may have sent it. `confirmed`: Stellar has it. `reconciled`: every coin is accounted for. `failed`: Stellar undid it, and only the fee is gone. `expired`: proven never to have happened. Only a confirmed or reconciled lap with a public transaction on the real network may be called real. There is none.

## When something goes wrong

| What | What happens |
|---|---|
| No answer after sending | The same bytes are sent again until the deadline, never a new payment |
| Our program dies | The next one finds the lap in the books and follows it to its end. It cannot compare the account's balance from before the crash, so it goes by Stellar's record of the payment |
| The provider has forgotten that far back | The lap stays open. "I do not know it" is not taken as "it never happened" |
| One unit is unexplained, or the fee is too high | No more laps until a person lifts the stop |
| Anybody wants to stop it | `pnpm orbit mainnet stop`, or make a file called `STOP` next to the books. A signed payment that was not sent is then left to die at its deadline, at most two minutes later |

No stop can undo a payment that Stellar has already confirmed.

## What is missing before a real dollar could fly

This is left out on purpose. It needs the owner's decision and a reviewed change to the code, not a setting.

1. A signer that accepts the real network, with its key in a key service or a hardware wallet and never in a file here.
2. A connection that may send, kept apart from the one that watches.
3. A second provider that confirms the result. Today the test flight asks one.
4. A new account used for nothing else, holding only the dollar for the lap and a little XLM.
5. Three different keys: approver, operator and account. Then the rules, filled in and signed.
6. Somebody other than the author reading `packages/canary`.

To close a campaign: follow every open lap home, let the approvals run out or remove the names from the rules file, move what is left to the owner's own account, and keep the books.
