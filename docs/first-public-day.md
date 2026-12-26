# Its first full day in public

[The public copy](https://orbitapi-production-374bf4ee.up.railway.app) flew for 24 hours, from 25 December 2026 at 15:55 UTC, and nobody touched it. Every dollar came home. We changed nothing on the server in that time, so this is one version, the one of commit `e830acd`.

**How to check it without us.** Stellar holds a note of every lap, signed by our own three reporters. `node exam.mjs --laps` counts the last 24 hours of them and asks Stellar only. Right after this day it said 288 laps written down, 288 home, never more than 7.1 minutes apart. The day has 289 laps because one left in its last seconds.

**What it does not show.** One day is short. The dollar, the euro and the pools of the laps are our own test contracts, so nobody else had a reason to disturb them. The longer trips, once an hour, went through other people's test contracts. The slowest lap took 2.4 minutes, and we kept no reason for it.

## From 2026-12-25 15:55 UTC to 2026-12-26 15:56 UTC (24.0 hours)

| | |
|---|---|
| Laps due | 288, one every 5 minutes |
| Of those, got home | 288, or 100.0% |
| Laps started | 289 |
| Home | 289 |
| Stopped by the route | 0 |
| Failed because of us | 0 |
| Still travelling | 0 |
| Never started | 0 |
| One lap | half within 19.4 s, 95 of 100 within 21.6 s, worst 2.4 min (289 measured) |
| Full Orbits due | 23, one every 60 minutes |
| Of those, the dollar got home | 23, or 100.0% |
| Full Orbits started | 24: 24 home, 0 stopped by an app, 0 failed because of us, 0 kept back, 0 still travelling |
| One Full Orbit | half within 3.4 min, 95 of 100 within 3.8 min, worst 4.1 min (24 measured) |
| One transaction, sent to settled | half within 4.1 s, 95 of 100 within 5.3 s, worst 20.5 s (2303 measured) |
| Transactions | 2231 sent: 2135 landed, 96 were turned down, as the trip meant them to be, 0 failed on Stellar, 0 ran out of time, 0 waiting |
| Network fees | 0.0391949 test XLM a lap, 11.3273308 in all |
| Lost to the exchanges | 0.0131772 test dollars a lap, 3.8082217 in all |
| Left to pay fees with | 9995.5202324 test XLM |
| Runs picked up after a stop | 0 |
| Dollars between two networks | 48 left, 48 arrived, 0 on the way |
| Looks at the real network | 1442, of which 1 had a problem. Longest time without one: 60.1 s |

### Each real app, over all of those Full Orbits
- Stellar's own exchange: got through 24 times, stopped 0 times, dropped by us 0 times
- Soroswap and Stellar's exchange: got through 24 times, stopped 0 times, dropped by us 0 times
- Blend: got through 24 times, stopped 0 times, dropped by us 0 times
- Circle's bridge to Arc: got through 24 times, stopped 0 times, dropped by us 0 times
- x402 and MPP: got through 24 times, stopped 0 times, dropped by us 0 times
- OpenZeppelin's private token: got through 24 times, stopped 0 times, dropped by us 0 times
- OpenZeppelin's smart accounts: got through 24 times, stopped 0 times, dropped by us 0 times
- Stellar's asset controls: got through 24 times, stopped 0 times, dropped by us 0 times
