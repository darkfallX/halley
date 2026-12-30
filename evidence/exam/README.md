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
65 rounds against [our public copy](https://gethalley.up.railway.app) on 26 December 2026: each of the 12 breaks five times, and five times nothing. The order and the sizes were drawn at random. [This file](announced-65.txt) held them. Before the first round we published only its sha256:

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

The recorded files name the address that our public copy had then. On 30 December 2026 it moved to a shorter one: same server, same accounts.

The ledger shows when we published the answer. It cannot show when someone first read a public transaction. [Play a round yourself](https://gethalley.up.railway.app/break) to choose a change on your own device.

## The repeat on 27 December

We ran the [same schedule](announced-65.txt) again after adding retries. The order was public by then. These are team tests on the public server. Here’s the whole run, including the part where our connection failed.

| Run | Right | Wrong | Unfinished | Healthy controls answered | Elapsed |
|---|---|---|---|---|---|
| [26 December, original](announced-65.json) | 56 | 0 | 9 | 3 of 5 | See the original records above |
| [27 December, repeat](repeat-27.json) | 34 | 0 | 31 | 3 of 5 | 1 h 8 min 58 s |
| [27 December, separate recovery of cases 35 to 65](recovery-31.json) | 30 | 0 | 1 | 2 of 2 | 44 min 30 s |

The repeat started at 14:37 UTC. We saved the answer to case 34 but lost access to Stellar before we could check it. The next 31 attempts couldn’t resolve the server’s name. When our connection came back, Stellar confirmed all 34 saved answers. The outage tells us nothing about how the pools were trading.

At 16:52 UTC we started a separate file with just the last 31 cases, in order. We got 30 answers. Case 62 timed out. We couldn’t establish whether the request reached the server, so we left it unfinished. [Total elapsed time](repeat-times.json) from the first start through the recovery, including the interruption and waiting for the hourly allowance, was 2 h 59 min 12 s. The timing file reports the median of the verifier’s successful answer times, which it prints to tenths of a second.

```sh
node exam.mjs --recheck evidence/exam/repeat-27.json
node exam.mjs --recheck evidence/exam/recovery-31.json
```

Both should return 2 because each contains unfinished cases. The original files are kept separately. A saved list now pauses after repeated failures to connect. Run the same command again to continue with the next case. The unfinished one stays in the file.
