# Try Halley

Start with [the real swap of 24 December](https://orbitapi-production-374bf4ee.up.railway.app), the first card on the front page, and [the same swap with test money](https://orbitapi-production-374bf4ee.up.railway.app/break/ad416415-8445-4073-bc17-96698573582a). That one was an honest pool that was too small. The next one is a pool that cheats.

Open [the saved Pool C test](https://orbitapi-production-374bf4ee.up.railway.app/round/7c3646d2-5147-44c5-a341-89d16b0f069e). You can start here even if a new test is taking a while. No sign-in or wallet needed.

## What happened to the money?

Follow the broken ring to Pool C. That’s where the test dollar stopped. Press **Compare the two payments**.

For 100 test euros the pool quoted 99.40 test dollars. We signed two orders and then made our own test pool pay 25% less. The direct swap succeeded with just 74.55 delivered. The guard checked the balances during the other swap and Stellar reversed it. The payer kept all 100 test euros.

Open both transactions. The failed one is the guarded swap. A separate treasury saw that the test dollar hadn’t come home and declined its next trade.

## What would an ordinary check have caught?

Scroll to the five checks. A simulation that counted the money caught the problem once it was there. The earlier quote couldn’t tell us what would change after signing. A native strict-send path payment already enforces its minimum. This experiment is about a contract that checks its own quote and then pays less.

[Try a new test](https://orbitapi-production-374bf4ee.up.railway.app/break). Choose the amount of the shortfall or leave everything healthy. Your browser submits the change to Stellar. Compare the time of the change, the attempted lap and the recorded answer.

## What can I use for a payout today?

[Ask about 1,000 USDC](https://orbitapi-production-374bf4ee.up.railway.app/size?from=USDC&to=EURC&amount=1000). Try 1,000,000 next. Notice which route Halley suggests, what it would pay and the minimum. Prices move, so the answer may change. If you see **Cannot tell** or **No answer**, hold off. [Here’s a dated example](../evidence/mainnet/2026-12-26-send-go.json) if you want to see the fields.

Halley reads mainnet quotes. The guard and our deliberately faulty pools run on Stellar testnet. No real payment is sent.

## Check it yourself

From the repository root with Node 22.18 or newer, run these against Stellar’s public testnet records.

```sh
node exam.mjs --recheck evidence/exam/pool-c.json
node exam.mjs --recheck evidence/exam/every-break.json
```

[Read the six transactions](proof.md#the-pool-c-test-on-stellar) or [run your own copy](../README.md#run-it-yourself).
