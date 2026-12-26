# Saved exams

`every-break.json` is one round of each of the 13 breaks, from 26 December 2026.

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

We play against our own server, so this tells how often Halley is right. It does not tell that nobody helped it. For that, [play a round yourself](https://orbitapi-production-374bf4ee.up.railway.app/break).
