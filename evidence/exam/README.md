# Saved exams

These are our own tests. The verifier needs Node 22.18 or newer and Stellar’s public testnet records. Run it from the repository root.

## One payment, two outcomes

[Pool C](pool-c.json) is a separate round from 27 December. We set a test pool to underpay by 25%. The direct order and the guarded order both specified 100 ODEUR in and at least 98.9059684 ODUSD out. The direct swap delivered 74.5507613 ODUSD. The guard call failed. These are lab tokens.

```sh
node exam.mjs --recheck evidence/exam/pool-c.json
node exam.mjs --recheck evidence/exam/every-break.json
```

The first check reads the two orders, actual transfers and transaction order from Horizon. The original quote of 99.4029833 ODUSD comes from a simulation. The second check covers each of twelve faults and one healthy control on December 26. These are separate from the 65 rounds below.

Exit 0 means every check passed. Exit 1 means a result was wrong. Exit 2 means there was incomplete evidence. The original 65 return 2.

## A long exam, announced before it began
65 rounds against [our public copy](https://orbitapi-production-374bf4ee.up.railway.app) on 26 December 2026: each of the 12 breaks five times, and five times nothing. The order and the sizes were drawn at random. [This file](announced-65.txt) held them. Before the first round we published only its sha256:

`b54d04651ac98dc7b79adf7d9f98810b769a4266c2040a8e07ea68ca7493a523`

| | Rounds |
|---|---|
| Right | 56 |
| Wrong | 0 |
| Not finished | 9 |

- Of the 56, 53 were breaks and 3 were copies in which nothing was broken. Half of the answers came within 6 seconds, the slowest took 31.
- **The nine that did not finish** are rounds 16, 17, 21, 22, 23, 24, 30, 37 and 46. In eight of them the computer that played did not reach our server, or got no answer from it, and never had a copy to break. In round 46 the break was made (Pool A frozen), and then the line was cut before the answer was read. We do not count any of them as right. Round 37 fell into the two minutes in which we updated the server. In the others we cannot tell our internet line from the server.
- Every line was played once, from first to last. None was repeated.
- After this the exam learned to ask again when the line drops. These 65 were played without that.

Mark them again without our server: `node exam.mjs --recheck evidence/exam/announced-65.json`. Every round is in [that file](announced-65.json).

The ledger shows when we published the answer. It cannot show when someone first read a public transaction. [Play a round yourself](https://orbitapi-production-374bf4ee.up.railway.app/break) to choose a change on your own device.
