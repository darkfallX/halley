# The first long run, stopped after four hours

This was meant to last 24 hours. We stopped it at 20:46 UTC, because it had shown us two faults of our own, and keeping it going would only have repeated them. Nothing is left out: every lap that failed is below. A second try, from 20:53 UTC, lasted 18 minutes: one of the four laps in it got home, and the first showed that our correction had a fault of its own. The run that counts began at 21:11 UTC the same day.

**What went wrong.** From about 18:40 the laptop's internet kept failing. Half the requests we tried by hand never got an answer. Halley dropped a lap after about a minute of silence, and at once after a blank answer from Stellar's test server. It now waits up to three minutes, and asks again after a blank one.

**What did not go wrong.** Every transaction that was sent landed once. No money went missing. No lap blamed the route for our own bad connection. When we stopped the program, two laps were still going. On the next start it found both by itself and closed them, and paid nothing twice.

## From 2026-12-24 16:33 UTC to 2026-12-24 20:39 UTC (4.1 hours)

| | |
|---|---|
| Laps due | 48, one every 5 minutes |
| Of those, got home | 39, or 81.3% |
| Laps started | 49 |
| Home | 39 |
| Stopped by the route | 0 |
| Failed because of us | 10 |
| Still travelling | 0 |
| Never started | 0 |
| One lap | half within 43.5 s, 95 of 100 within 3 min, worst 3 min (39 measured) |
| One transaction, sent to settled | half within 3.6 s, 95 of 100 within 7.8 s, worst 21.8 s (120 measured) |
| Transactions | 120 sent: 120 landed, 0 failed on Stellar, 0 ran out of time, 0 waiting |
| Network fees | 0.0380853 test XLM a lap, 1.5995852 in all |
| Lost to the exchanges | 0.0346116 test dollars a lap, 1.4536899 in all |
| Left to pay fees with | 9940.0758498 test XLM |
| Runs picked up after a stop | 0 |
| Dollars between two networks | 0 left, 0 arrived, 0 on the way |
| Looks at the real network | 191, of which 23 had a problem. Longest time without one: 97.3 s |

### Every lap that did not get home
- 2026-12-24 18:40 UTC, our fault: our worker hit a problem (`55ea7d8e-22b8-4f64-97a0-8b0f8a5a7662`)
- 2026-12-24 19:00 UTC, our fault: Cannot convert undefined or null to object (`faf87779-4bd4-48a9-bc09-39e7f43a6a18`)
- 2026-12-24 19:20 UTC, our fault: our worker hit a problem (`ba6efb02-a3ab-48c6-a70a-c554b3f3c2ca`)
- 2026-12-24 19:50 UTC, our fault: Cannot convert undefined or null to object (`f1671944-3cc6-47ec-8931-f0e44200fd76`)
- 2026-12-24 19:55 UTC, our fault: our worker hit a problem (`1ebd236d-1ea1-474e-89ab-4d3a8367f185`)
- 2026-12-24 20:10 UTC, our fault: our worker hit a problem (`e5aa292f-b1ed-40f9-ba3a-cc3f2f0dd081`)
- 2026-12-24 20:15 UTC, our fault: our worker hit a problem (`9015d08a-7d6d-4d24-8770-a2764b49448a`)
- 2026-12-24 20:20 UTC, our fault: our worker hit a problem (`c8a28fd7-2768-4c9d-ae4a-5bdfbffdf348`)
- 2026-12-24 20:25 UTC, our fault: our worker hit a problem (`36bc37f3-a7dd-4b8f-85be-2cb949a76b54`)
- 2026-12-24 20:35 UTC, our fault: not enough fresh prices (`cda17778-b2d7-428d-9979-299cb867455a`)

### Alerts
- 2026-12-24 18:45 UTC, halley/laps: We have had no result from the public dollar for too long. This says nothing about the route. Over at 2026-12-24 18:47 UTC
- 2026-12-24 19:05 UTC, halley/laps: We have had no result from the public dollar for too long. This says nothing about the route. Over at 2026-12-24 19:06 UTC
- 2026-12-24 19:23 UTC, halley/watcher: We have lost sight of the real network. This says nothing about it. Over at 2026-12-24 19:23 UTC
- 2026-12-24 19:24 UTC, halley/watcher: We have lost sight of the real network. This says nothing about it. Over at 2026-12-24 19:25 UTC
- 2026-12-24 19:25 UTC, halley/laps: We have had no result from the public dollar for too long. This says nothing about the route. Over at 2026-12-24 19:28 UTC
- 2026-12-24 19:49 UTC, halley/watcher: We have lost sight of the real network. This says nothing about it. Not over yet
- 2026-12-24 19:55 UTC, halley/laps: We have had no result from the public dollar for too long. This says nothing about the route. Over at 2026-12-24 20:01 UTC
- 2026-12-24 20:15 UTC, halley/laps: We have had no result from the public dollar for too long. This says nothing about the route. Over at 2026-12-24 20:30 UTC
