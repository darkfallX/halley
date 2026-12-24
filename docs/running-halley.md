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
docker run -p 8787:8787 -v halley:/app/.data halley
```
The image has no keys. It makes its own test accounts on the first start, which takes a minute or two.

It used 190 to 400 MB of memory here, and the database held 87 MB after a day and a half of heavy testing. Half a gigabyte of memory and a few of disk are enough to begin with.

**On Railway**, which builds the image from the repository:
1. New project, from this GitHub repository. It finds the `Dockerfile` by itself.
2. Add a volume to the service, mounted at `/app/.data`.
3. Variables: `VISITOR_HEADER=x-real-ip`, so that limits count each visitor, and `RAILWAY_RUN_UID=0`, because the disk is made for root.
4. Settings, Networking, Generate Domain. Then set the health check path to `/v1/status`.

We have not run it there yet. The same image was tried on GitHub's computers: it started with an empty disk, sent a dollar home, and remembered it after a restart.

## While it runs
| Look at | How | Good |
|---|---|---|
| Is it up, and is it doing its work? | `/v1/ready` | 200 |
| The last day | `pnpm orbit operations --hours 24` | Laps due and laps home match. Every failure has a reason |
| What stopped | `pnpm orbit incidents` | Nothing open |
| Copies of the database | `.data/backups` | A new one every 6 hours |

Money is added up after every lap. Contract storage and test accounts are topped up without help.

## When something goes wrong

**A Stellar server is silent.** Do nothing. Halley asks another one, says "unknown" and never "broken", and catches up by itself. If both are down, laps wait.

**Laps have stopped, and `/v1/ready` says money did not add up.** This is the one stop only a person can lift.
1. Leave it stopped. Copy the whole `.data` folder somewhere safe.
2. Find the lap in `pnpm orbit incidents`, and look its transactions up on Stellar.
3. Stop the server and run `pnpm orbit reconcile`. It looks up anything unfinished and starts nothing new.
4. When you know why, `pnpm orbit resume`. Do not make a trade by hand to even things out: that hides the cause.

**The program or the computer died.** Start it again. It looks up every payment by its hash before doing anything else, so nothing is paid twice.

**The database is damaged.** Stop the server, `pnpm orbit restore`, then `pnpm orbit reconcile`. What was there is kept beside it.

**Stellar wiped its test network.** It does this a few times a year. Halley notices at the next start, sets the old records aside with the date in their names, and makes new accounts and pools. Old receipts can still be read, but Stellar can no longer confirm them. If the copy was running, restart it. To renew the addresses in this repository, whoever holds its keys runs `pnpm testnet:deploy`.

**A new version misbehaves.** Stop it, `git checkout` the version before, `pnpm install`, `pnpm start`. If the new version had changed the database, also `pnpm orbit restore` a copy from before. Going back to older code does not take back a transaction that has settled.

**A key leaked.** They are test keys and hold test money. Stop the server, move `.data` away, and start. It makes new ones, and new pools with them.
