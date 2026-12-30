# Running Halley

For whoever looks after a copy that other people use. To try it on your own computer, `pnpm start` is enough.

## Before you open it to people
1. `pnpm run doctor` says that this computer can run it.
2. `pnpm testnet:verify` says that the live contracts are the ones in this repository.
3. `pnpm check` passes.
4. `pnpm orbit mainnet status` says that real money is off. This version cannot send any.
5. Copy `.env.example` to `.env` and choose the settings. On a public server, set `HOST=0.0.0.0`. If a hosting company stands in front, set `VISITOR_HEADER` to the header in which it writes the visitor's address, or `TRUST_PROXY=1` if the proxy is your own. Halley will not start if `LOCAL_ALERTS=1` meets a public address.
6. Give it a disk that survives a restart, and mount it at `.data`. It holds the database, its copies and the test keys. Without it, every restart makes new accounts and forgets every lap.
7. Point an outside watchdog at `/v1/ready`. It answers 200, or 503 with the reasons.

One copy of the program per `.data` folder. A second one refuses to start.

## In a container
```sh
docker build -t halley .
docker run --restart on-failure -p 8787:8787 -v halley:/app/.data halley
```
`--restart on-failure` matters: Halley [ends itself when it hangs](#when-something-goes-wrong), and counts on being started again. Docker does not do that by itself.

The image has no keys. It makes its own test accounts on the first start, which takes a minute or two.

It used 310 to 420 MB of memory here, on one processor, with a full trip and its private step. Half a gigabyte of memory and of disk are enough to begin with, and [what it keeps](#what-it-keeps) says how that disk lasts.

### On Railway
[Our public copy](https://orbitapi-production-374bf4ee.up.railway.app) runs there, on the trial plan: 1 GB of memory and half a gigabyte of disk. Railway builds the image from the repository.
1. New project, from this GitHub repository. If it offers several services, keep `api` and delete the rest. Leave the root directory, the build command and the start command empty, so that it uses the `Dockerfile`.
2. Add a volume to that service, mounted at `/app/.data`.
3. Set three variables:

| Variable | Why |
|---|---|
| `PORT=8787` | The port that the address leads to |
| `VISITOR_HEADER=x-real-ip` | Limits count each visitor. Railway writes this header itself: we sent 13 made-up ones, and were still stopped after 10 tries |
| `RAILWAY_RUN_UID=0` | Railway makes the disk for root |

`railway.json` also sets 90 seconds for dollars on their way to come home, before an update stops the program. Railway's own default is 0, which cuts them off. We have not seen this one at work yet.

4. Settings, Networking, Generate Domain, with port 8787.
5. Look at Settings, Deploy, Restart Policy. It should say "On Failure", which is Railway's own default. On the trial plan it starts a failed program again at most 10 times.
6. Look at Settings, Watch Paths. It should hold the list from `railway.json`: everything that goes into the container, so that a push that only changes a document does not restart the server. Our service went on watching only `apps/api`. Then copy the list there by hand, or press Deploy after a change to the website.
7. The disk now holds the only copy of its keys. Save its addresses in this repository, so that every other copy knows its receipts: `curl <address>/v1/addresses > config/testnet/public.json`. Do the same again if that disk is ever lost.

What to expect, measured there on 25 December 2026:
- The first dollar left 90 seconds after the first start.
- Every push to the branch it follows is an update. Ours gave no answer for 45 seconds, and then went on with the same addresses, keys, laps and receipts.
- A visitor's dollar was on its way during that update, without the last variable. Its payment was looked up and had landed. The lap was closed as "could not finish", and nothing was sent twice.

## While it runs
| Look at | How | Good |
|---|---|---|
| Is it up, and is it doing its work? | `/v1/ready` | 200. It also says how much disk is left, and how much memory and processor time is used |
| The last day | `pnpm orbit operations --hours 24` | Laps due and laps home match. Every failure has a reason |
| What stopped | `pnpm orbit incidents` | Nothing open |
| Copies of the database | `.data/backups` | A new one every 6 hours |

Money is added up after every lap. Contract storage and test accounts are topped up without help.

A lap leaves every 5 minutes, and a Full Orbit every hour. `LAP_EVERY_MINUTES` and `ORBIT_EVERY_MINUTES` change that, and 0 turns them off.

## What it keeps
Halley never stops, so whatever it keeps for ever has to be small. It cleans up after itself once an hour.
- For one day, everything stays just as it was written down.
- After that, a finished run is packed: its receipt, its report and its steps. It is opened again and compared before the loose copy is let go. Every lap, failure and receipt stays, and every count.
- After a day it also lets go of the prices behind each look at the real network, and of events there. When each look was, and what it found wrong, stays. The looks that an incident points to stay whole.
- It keeps 8 copies of the database, or fewer on a small disk. They may use a fifth of it, and must leave 100 MB free. The newest always stays.

Half a gigabyte of disk really holds about 434 MB. In [our test](commands.md), a month of 388 laps and 34 Full Orbits a day left 159 MB of it free. After that it fills by about 5 MB a day. `/v1/ready` says "the disk is nearly full" when less than 60 MB is left: give it a larger one then.

## When something goes wrong

**A Stellar server is silent.** Do nothing. Halley asks another one, says "unknown" and never "broken", and catches up by itself. If both are down, laps wait.

**Laps have stopped, and `/v1/ready` says money did not add up.** This is the one stop only a person can lift.
1. Leave it stopped. Copy the whole `.data` folder somewhere safe.
2. Find the lap in `pnpm orbit incidents`, and look its transactions up on Stellar.
3. Stop the server and run `pnpm orbit reconcile`. It looks up anything unfinished and starts nothing new.
4. When you know why, `pnpm orbit resume`. Do not make a trade by hand to even things out: that hides the cause.

**The program or the computer died.** Start it again. It looks up every payment by its hash before doing anything else, so nothing is paid twice. A dollar that was away is then traded home, and its receipt says that it came late, and why. If it cannot come home yet, the log says why, and Halley tries again every hour and at every start. It gives up a day after the last thing it learned about that dollar, but never while a payment may still land. This works for laps that left with this version or a newer one.

**Halley lost sight of a dollar and went on.** That happens when Stellar's servers do not answer right after a trade was sent. The lap is closed as our own fault. Within the hour, Halley asks Stellar what became of that trade and brings home what is still away. The page of that lap then says so. Its signed receipt stays as it was.

**The program hangs.** If laps are due and none has ended for 20 minutes, Halley writes one line to its log that begins with `watchdog:`, and ends itself with a failure, so that its host starts it again. It does this even when the program itself is stuck. It never does it while laps are on hold or switched off, or during a normal stop. With `pnpm start` on your own computer nobody starts it again, so look at the terminal.

**The database is damaged.** Stop the server, `pnpm orbit restore`, then `pnpm orbit reconcile`. What was there is kept beside it.

**Stellar wiped its test network.** It does this a few times a year. Halley notices at the next start, sets the old records aside with the date in their names, and makes new accounts and pools. Old receipts can still be read, but Stellar can no longer confirm them. If the copy was running, restart it. To renew the addresses in this repository, whoever holds its keys runs `pnpm testnet:deploy`.

**A new version misbehaves.** Stop it, `git checkout` the version before, `pnpm install`, `pnpm start`. If the new version had changed the database, also `pnpm orbit restore` a copy from before. Going back to older code does not take back a transaction that has settled.

**A key leaked.** They are test keys and hold test money. Stop the server, move `.data` away, and start. It makes new ones, and new pools with them.
