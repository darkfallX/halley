# Evidence register

A dated record of what we ran and what came out, mostly from the days of building. The newest results are on [the proof page](proof.md).

## Before building, 23 Dec 2026

| Item | Found | How |
|---|---|---|
| Stellar test network | Protocol 30, passphrase `Test SDF Network ; September 2015` | `getNetwork` |
| Rust, Node, pnpm | 1.99.1, 22.21.0, 10.24.0 | Local version commands |
| Docker, PostgreSQL, Stellar CLI | Not installed on the build machine | Local check |
| soroban-sdk, @stellar/stellar-sdk | 30.1.0, 17.5.0 | crates.io, npm registry |
| Blend SDK 4.0.0 | Needs exactly stellar-sdk 17.4.0 | npm registry |
| x402 2.35.0, Smart Account Kit 0.11.1 | Need stellar-sdk 17.4 or newer | npm registry |
| Stellar MPP 0.7.1 | Needs stellar-sdk 15.1, so it must be isolated from the rest | npm registry |
| Soroswap factory and router on testnet | Contracts exist and are not archived. No swap made | `getLedgerEntries` |
| Blend v2 pool and factory on testnet | Contracts exist and are not archived. No deposit made | `getLedgerEntries` |
| Circle test USDC to XLM on testnet | Quoted about 9.0 XLM for 1 USDC. No trade made | Horizon path query |
| Test EURC on testnet | No path from test USDC for the two most-held issuers | Horizon path query |
| Fixed test case | All 12 outputs and all 3 closed-loop values recomputed and match | Integer arithmetic in Python |
| February anomaly | One trade at 00:10:21 UTC, price 106.7373, 5.35 USDC. Next recorded trade 36 seconds later at 1.0570 | Horizon trades |

## What has been built, 23 Dec 2026

| Item | Found | How |
|---|---|---|
| Money, records and receipts | 15 of 15 tests pass. They cover a repeated request, a restart, a lost lease and a tampered receipt | `pnpm test` |
| Contracts | 20 of 20 tests pass, run natively and not yet as deployed code | `pnpm test:contracts` |
| Bug found by those tests | The registry's vote key was 296 bytes against a network limit of 250. Now stored under a hash | Test failure, then a passing rerun |
| Local database | PostgreSQL runs inside the process through PGlite, so no server is needed. It allows one process at a time | Restart test |
| Network code | Reads the live test network correctly | Read-only calls |

### On the test network, 23 Dec 2026

| Item | Found | How |
|---|---|---|
| Deployment | 6 contract types, 9 contracts, plus 2 token contracts. IDs in `config/testnet/manifest.json` | `pnpm testnet:deploy` |
| First lap | 1.0000000 out, 0.9939980 home, exactly the value worked out beforehand. Ledgers 6399927 and 6399935 | `evidence/7ea12679-2ebd-498a-b7b8-29c868fa6699` |
| Second lap | 0.9939563 home. Lower because the first lap moved the shallow pool's price | `evidence/df378203-2f7c-46e5-88c5-617339bf159a` |
| Recorded refusal | 10,000 through the shallow pool refused with code 14, and no tokens moved, on both laps | Horizon |
| Receipt check | 10 of 10 checks pass on both laps. A copy with one changed number fails 2 checks | `pnpm orbit verify` |
| Crash after broadcast | The restarted worker found the payment by its hash. The account shows one trade, not two | `apps/cli/src/crash-drill.ts` |
| Treasury | Traded 1 unit, which the last lap covered ([d8997a13](https://stellar.expert/explorer/testnet/tx/d8997a136520aa971d6940d307c9b88a801e3097489ccd55039b5ab293ae2d27)), and refused 2 units with code 24 ([cdb82399](https://stellar.expert/explorer/testnet/tx/cdb823996650d6fe94d26e3186e6510b867f144f9dff290cb4d99161936a0617)) | `apps/cli/src/treasury-drill.ts` |

**Limits**
- Both laps used our own lab pools and lab tokens. No real app has been touched.
- We run all the reporters and both price feeds, so they are one party, not independent ones.
- The first receipt's fee total leaves out the refusal's fee. Fixed before the second lap.
- Rent: the first user of a new contract paid 5.86 test XLM, and the treasury's first trade 2.90. Later trades cost about 0.03. The likely cause is `keep_alive` extending storage for 30 days. The server now pays this itself.

### API, sessions and laps that run by themselves, 23 Dec 2026

| Item | Found | How |
|---|---|---|
| A visitor's lap | Dollar home after 17 seconds, whole lap in 23. No wallet, key or account | `evidence/d67c879c-2e86-4de1-b15b-bd35b0b40532` |
| A stop broken in secret | Pool C was changed to pay 10% less. Halley named Pool C 13 seconds later, with laps every minute. [A second try](#the-full-orbit-your-own-amount-and-alerts-24-dec-2026) took 23 seconds. The public record changed to stuck, and the treasury refused to trade ([e55ffda3](https://stellar.expert/explorer/testnet/tx/e55ffda3733df92462fa033d94abdd0495dcb80eed9c6a27e11259a6d5f1053b)). After the repair, everything recovered without help | `apps/cli/src/break-drill.ts` |
| The stuck lap's receipt | Passes every check, and shows the dollar still held as 0.9968308 ODEUR | `evidence/f92a1943-de36-4e7a-999f-72c9b243f968` |
| Server killed just after sending a payment | The restarted server settled that payment and did not resend it | Process killed by hand |
| Three visitors at once, plus the public lap | All came home. 41 to 51 seconds each | `pnpm orbit run`, three in parallel |
| Pool upkeep | A 1,000-unit lap pushed Pool A out of balance and the server traded it back | Pool reserves |
| Double click, limits, reconnects, status | 24 of 24 tests pass | `pnpm test` |

**Bugs found by running it:** both reporters signed at once, so laps were not published. Reused accounts ran short on 1,000-unit laps. The alarm would have flickered off during each new attempt. All fixed.

**Limits**
- The server runs on one computer. There was no public link until [25 December](#on-a-public-server-25-dec-2026).
- How fast a broken stop is named depends on the schedule. At the default of one lap every 5 minutes it could take over 5 minutes.
- A person broke the pool on purpose. No real outage has been caught.

### Watching the real network, 23 Dec 2026

Read-only. No real money moved, and there are no keys for the real network anywhere in this project.

| Item | Found | How |
|---|---|---|
| A real dollar, on paper | $100 would come home on all three routes. $1,000 would lose about 11.4% in Soroswap's direct USDC/EURC pool, matching the pool's own reserves exactly | `evidence/mainnet/2026-12-23-first-look.json` |
| Fair prices | At least 2 sources must agree. Reflector, RedStone, Kraken, Bitstamp and Coinbase were used. Chainlink was read and left out, because its prices were 1 to 19 hours old | `pnpm orbit mirror` |
| Blend's fixed pool | Takes deposits and pays out, but borrowing is switched off (status 3) | Read from the pool. Meaning taken from Blend's source |
| Coin issuers | Circle can freeze USDC and EURC, but cannot take them back | Issuer account settings |
| It cannot send | The watcher has a fixed list of 5 questions, and sending is not one. Its code never loads a key or the sending code | `packages/mirror/test`. Adding "send" to the list made a test fail |
| A dead provider | It switched to a backup, and all amounts matched the main provider's | Live, with an address that does not exist |
| Saved records | A saved look matches its fingerprint, and a changed one does not | Live |
| Tests | 46 of 46 pass. Breaking 3 safety rules on purpose failed the right tests each time | `pnpm test` |

**Bugs found by running it**
- The first version said $1,000 would lose 22% on the Stellar DEX. That was our rule, not the market: it banned coming back through a market. Fixed, and the real loss is under 1%.
- A payment that was saved but never reached the network stopped the server from ever starting again. Found by killing the server. It had also happened once by itself in an hour. Fixed, and the stuck database recovered.

**Unattended test-network laps:** 49 of 52 public laps came home between 12:12 and 13:04 UTC, about one a minute. Of the other three, one was our break drill, one was cut off when we killed the server, and one was a payment the network never picked up. Halley blamed itself for that one, not the pool.

**Limits**
- These are quotes at one moment, not trades. Network fees are not counted.
- "Different sources" means different companies. They may watch some of the same exchanges.
- Only one Soroswap pool is checked. Soroswap's own app may find a better way round.
- For Blend, the result is worked out from the pool's numbers, not simulated.
- RedStone and Chainlink only post when a price moves, so an old price is not always wrong. We leave out anything older than an hour.
- Pyth is not used, because it needs an account and a key.
- The loss limits (3% a stop, 5% a trip) are our own choice and have not been tuned.
- Alerts were only shown in the API that day. Sending them came on 24 December, below.

### The question before a payment, 26 Dec 2026

Read-only. Nothing was sent. The same 1,000 USDC to EURC, asked at every place at 14:37:02 UTC, ledger 66200872:

| Place | Would arrive | Against a fair price | Good enough at 0.5%? |
|---|---|---|---|
| Stellar's own exchange | 936.5104638 EURC | 0.32% better | Yes |
| Aquarius USDC/EURC pool | 930.9262776 EURC | 0.28% worse | Yes |
| Soroswap USDC/EURC pool | 831.4625058 EURC | 10.93% worse | No |

The answer was go, through Stellar's own exchange, and to accept no less than 928.8131224 EURC. These are quotes, not trades. We asked from our own computer, with fair prices from our public copy's look at 14:36:12 UTC.

| Item | Found | How |
|---|---|---|
| A go, a wait and a cannot tell | Three real answers, each with its time and ledger | `evidence/mainnet/2026-12-26-send-*.json` |
| What one answer costs | About 7 requests and 1 to 4 seconds with the watch's prices. 16 to 19 requests and 13 to 16 seconds without | Counted on 26 Dec |
| Many questions at once | A look took 1.8 s during 300 questions and 2.2 s alone. 12 were answered and 288 were asked to come back | On a pretend network with 0.2 s a request |
| Watching Aquarius too | 59 requests a look instead of 48 or 49, and about 10 seconds either way | 16 looks, taken in turns |
| Which Aquarius pools | Named on chain by Aquarius's own router, whose address is on its official page. No page of theirs names the pools | `config/mainnet/watch.json` |
| What we leave out | Aquarius has a second USDC/XLM pool that is deeper than the one we ask. It paid 0.1% more for 1,000 USDC and 1.7% more for 20,000 | Read on chain at ledger 66201523 |

### How much can safely go, 23 Dec 2026

"Safe" means losing at most 3% at a stop. Nobody's balance is checked, and "you have too little" is never mixed up with "the market is too small".

**On the test network**, with real test trades. Seven brand-new pools were made, each holding exactly the amounts in the fixed test case.

| Item | Found | How |
|---|---|---|
| The fixed test numbers | 12 of 12 single trades match to the last digit | Quotes from the contracts, `evidence/capacity/depth-v1.json` |
| Round trips | 1 came back as 0.9939980. 10,000 came back as 8,957.9405877 with no protection, and as 9,746.0453596 with the guard, which refused Pool A and used Pool B | Settled trades, same file |
| The exact edge of Pool A | The guard allowed 2,791.8807968 and refused 2,791.8807969. Nothing moved on the refusal | A settled trade and a recorded refusal, same file |
| While laps kept trading | 9 of 9 answers were exact, and every contract and guard check agreed | `pnpm orbit capacity --lab` |

**On the real network**, read-only, for USDC to EURC at 13:53 UTC. These are quotes at one moment, not trades.

| Way | Largest that passed | First that failed | How sure |
|---|---|---|---|
| Stellar DEX | 88,480 | 89,200 | Sampled. Amounts between the ones we tried were not checked |
| Soroswap's direct USDC/EURC pool | 229.9187997 | 229.9187998 | Exact. Soroswap's own quote agreed at all 3 amounts we checked |

Record: `evidence/mainnet/2026-12-23-limits.json`. 70 of 70 tests pass. Breaking 2 rules of the search on purpose made the right tests fail.

**Bugs found by running it**
- The free real-network provider turned us away for asking too much at once, so routes showed "unknown". Requests now wait their turn and try again.
- One-way answers for our pools were capped by the limit for the way home. Fixed.
- A mismatch was blamed on "the pool probably changed" without checking. It now checks, and says so plainly if our own maths is wrong.

**Limits**
- The answer moves with the market. The DEX limit was between 87,040 and 88,480 in 22 minutes.
- Our test pools take 13 to 24 seconds, because the free test-network provider answers about 4 questions a second.
- Splitting one trade over two markets is not tried.
- Network fees are not counted.
- A limit is not advice, and no answer allows any spending.

### Replaying the 2026 incidents, 23 Dec 2026

Built from the original ledgers in the public AWS archive. The replay sees only what was public at each second, 5 seconds late. Halley did not exist then, so this shows what its rules **would have** said. It is not a record of it saying so.

| Rule | Where it came from | February: before the 3 loans | August: before the 391 losses |
|---|---|---|---|
| Trust the newest price | Common practice | Fine, 3 times | Fine 389, cannot tell 2 |
| Trust a price the feed repeats | What the pool did, with our own guess at the threshold | Fine, 3 times | Not used |
| Two sources must agree, within 1.5% | Ours, set before we looked | Stop, 3 times | Stop 226, fine 163, cannot tell 2 |
| Would a dollar come home, within 3% a stop | Ours, set before we looked | Stop, 3 times | Stop 170, fine 219, cannot tell 2 |
| A share's backing must never fall | **Designed afterwards**, so it proves less | Not used | Stop 387, fine 1, cannot tell 3 |

**February.** The dollar lap would have raised the alarm at 00:10:14 UTC, 10 min 36 s before the first loan. Between 00:10:09 and 00:11:27, a dollar spent on USTRY with no protection would have come home as $0.0099. A lap every hour had a 2% chance of being caught in those 79 seconds, every 5 minutes 26%, every minute 100%.

**August.** Nothing warned before the first loss. The rules spoke 5 seconds after it, when 852,529 of the 898,901 USDC was still to go. Stopping then would have needed somebody able to pause the pool.

| Check | Found | How |
|---|---|---|
| Ledgers match Stellar's own | 22 of 22 ledgers checked had the same fingerprint in the archive, in Stellar's API and in our records | `pnpm orbit history verify` |
| A forged record is caught | Changing the false price, or adding a loss, and sealing the record again made the check fail | Tried by hand |
| Our contracts, on the test network | 7 recorded moments, each traded with and without the guard. 21 of 21 checks pass | `evidence/incidents/testnet.json` |
| No early knowledge | Letting the replay learn 60 seconds early made 8 tests fail | Broken on purpose, then restored |
| Tests | 89 of 89 pass | `pnpm test` |

**Where the rules fail**
- In February the two-source rule was partly lucky. Its second source was the last trade, and a trade of 0.000008 USTRY had just corrected it. Without that trade the rule would have allowed the first loan. The dollar lap would still have refused all three.
- If every price source copies the false price, the guard allows a trade that returns about 1% of the money. Shown on the test network.
- In August the two-source rule missed 163 losses, because other traders soon brought the two prices back together.
- On ordinary days around February the two-source rule raised one alarm outside the incident in 51 hours. It lasted 12 seconds and the price really had moved. For August we have only 40 quiet minutes, so we cannot say how often the pool rules are wrong.

**Bugs found by running it**
- After a ledger we do not hold, the replay carried the pool's old balances forward, which made three false losses and flattered our rules by up to 18 losses. It now says "cannot tell".
- The first check could be fooled by a forger who hid the false trade, because the record itself chose what to check.
- The test for early knowledge passed when it should have failed. Rewritten.

**Limits**
- After 04:44 on 25 August we hold only 410 ledgers, those with transactions from the accounts behind the losses.
- Feed prices and pool balances are not covered by the network's fingerprint, so there we rely on the archive.
- The normal sellers leaving in February was first published by Script3. The time of the first public statement was not found for either incident.
- In the test-network version, prices are the recorded ones but the pool's size is our choice.

### Replaying 6 December 2026, 26 Dec 2026

Built from all 721 original ledgers from 12:30:00 to 13:30:00 UTC. Six pools were emptied between 12:42:20 and 12:47:35. Halley did not exist then and did not watch these pools.

| Rule | Where it came from | Just before each of the 6 losses |
|---|---|---|
| Would a dollar come home from this pool? | Ours, set before we looked. We put it to these pools only afterwards | Cannot tell, 6 times |
| One pool of this kind is empty, so stop its whole kind | **Designed afterwards**, so it proves less | Stop 5, fine 1 |

The first pool paid nothing from 12:42:20. With news 5 seconds late, a watch that never looks away would have known at 12:42:25. A watch like ours looks once a minute and says stop after two bad looks in a row. The second look would have started by 12:44:24, 2 min 41 s before the second pool was emptied, and the answer comes when that look is done. Still inside the other five then: 24,546 USDC, 25,917 USDT0, 0.3052 BTC, 246.18 SOL and 10.04 ETH.

| Check | Found | How |
|---|---|---|
| Ledgers match Stellar's own | 46 of 46 checks pass | `pnpm orbit history verify --dataset december` |
| The price formula is the pools' own | 252 of 252 ordinary swaps, to the last digit | `packages/history/test/december.test.ts` |
| False alarms | None of the 45 other pools ran out of a coin in this hour. 7 had none or almost none of some coin before the record begins, and are not counted | Same test |

**Limits**
- It would not have saved the first pool. It could have reduced the loss, but only if the pools' owner had listened and acted. Swaps were switched off on 51 pools from 13:21:55 to 13:22:15.
- With news 5 minutes late, a watch like ours could not have reduced the loss: all six pools were empty by then.
- A watch that had been running longer could have raised a false alarm for 2 of the 45 other pools. The rule is quiet about them only because it never saw them pay.
- Stopping the whole kind would also have stopped 45 pools that nobody emptied.
- We chose the six pools knowing what happened to them, and one hour says little about false alarms.
- What a pool held before its first change that hour, its fee and its switch are not covered by the network's fingerprint, so there we rely on the archive.

### Breaking things on purpose, 23 Dec 2026

The Failure Lab breaks one thing at a time, on test contracts made for that experiment alone. **Control** has no fault. **Careless** meets the fault with the protection people normally use. **Halley** meets the same fault with the guard and its own records.

| Experiment | Careless | Halley |
|---|---|---|
| `small-versus-large` 10,000 through a small pool | Got 9,066.1, even with a 0.5% slippage limit | Refused with code 14. Used the deep pool and got 9,871.6 |
| `poor-execution` The pool pays 10% less than it says | Promised 99.6, got 89.6 | The trade failed on Stellar with code 16, and the 100 stayed put |
| `shrinking-pool` 90% of the pool leaves after the check | Got 906.6 for 1,000 | The signed trade failed on Stellar with code 14. Used the deep pool and got 996.0 |
| `bad-prices` One price is late, then disagrees | Not run | Refused with codes 12 and 13. Traded once the prices agreed |
| `locked-savings` The vault closes | Not run | Showed 10 as still owed, not home and not lost. All 10 came back when it opened |
| `slow-bridge` The message is not approved | Wanted to send 10, sent 20 | Sent 10 once. A second delivery is refused with code 204 |
| `lost-answer` The shop's reply is lost after payment | Paid 2 for one report | Paid 1 |
| `killed-worker` The process is killed mid-payment, twice | Paid 2 instead of 1 | Both shops got exactly 1 |
| `revoked-agent` Permission is taken away after signing | Not run | The trade failed on Stellar with code 19. The owner could still withdraw |
| `worried-treasury` The dollar is stuck, then no news | Not run | Stopped new trades with codes 21 to 24. Withdrawals kept working |
| `lost-connection` Our providers go silent, on the real network, read-only | Not run | Switched provider, counted nothing twice, then said "cannot tell". Called nothing broken |
| `everything-at-once` Late price, drained pool, cut connection | Not run | Blamed each one correctly, in turn. Used the good pool |

| Check | Found | How |
|---|---|---|
| All 12 on the final code | 12 of 12 as expected, 109 of 109 checks | `evidence/experiments` |
| Looked up again on Stellar | 225 of 225 look-ups confirmed: how each transaction ended, amounts moved, and refusal codes | `pnpm orbit experiment verify` |
| Forged reports | A wrong code, a failed trade called settled, a made-up amount and an invented transaction were all caught, even with a valid signature | Tried by hand |
| A weakened guard | With the loss limit at 30%, `poor-execution` said "not as expected" and showed the missing money | Broken on purpose, then restored |
| It can break only its own things | It refuses every shared address, and contracts with a fault switch refuse to exist off the test network | `packages/lab/test`, `contracts/contract-tests` |
| Tests | 101 of 101, and 27 of 27 for the contracts | `pnpm test`, `pnpm test:contracts` |
| New deployment | The pools and feeds now refuse to run off the test network, and the treasury can let an agent trade within limits. Everything was deployed again with new addresses. Older receipts still check out | `config/testnet/manifest.json` |

**Bugs found by running it**
- A transaction that reached Stellar after its deadline was treated as a hard failure, without checking whether an earlier try had landed. It is now looked up, and replaced only when proven dead.
- The second test-network provider is many machines, and some lag. One said a trade that had just settled had not happened. Answers older than our own last transaction are now thrown away.
- The deploy script skipped finished steps by name, so changed contract code would have been ignored.
- The careless trader first accepted any price at all, which flattered us. It now has a 0.5% slippage limit.
- One check passed for the wrong reason: a second payment was refused by a lock, not because the first might have landed.

**Limits**
- The vault, bridge and shop are our own stand-ins. Real apps come next.
- The faults are ones we thought of. An unknown fault may look different.
- Balances we read, and what our own program did, cannot be looked up later. The checker lists those as "only our word".
- Stellar's servers remember for about a week why something was refused. Since [25 December](#on-a-public-server-25-dec-2026) our receipts carry the contract's own words, and those can be checked for good. Why an undone trade was undone is kept nowhere: 4 such reasons in these trials cannot be asked for after a week.
- In `shrinking-pool`, a trader who signed before the pool shrank would have been saved by an ordinary slippage limit.
- Each experiment takes 1 to 7 minutes, mostly waiting for free test-network servers.

### Trips through real apps, 23 Dec 2026

Each trip ran through our server, as a visitor would run it, on the test network. The apps are real. The money is free test money.

| Trip | What was shown | Checks | Looked up afterwards |
|---|---|---|---|
| R02 Stellar's exchange | 1 USDC to XLM and back. A price nobody offers was turned down by the network | 11 of 11 | 15 of 15 |
| R03 Soroswap | The guard refused Soroswap's price for the way out and wrote that on Stellar. The dollar used Stellar's exchange instead, and came home through Soroswap under the guard | 12 of 12 | 16 of 16 |
| R03 again on 29 December, now with Aquarius beside it | The guard refused Soroswap's price for the way out. The dollar used Stellar's exchange, and came home through Aquarius under the guard | 14 of 14 | 16 of 16 |
| R04 Blend | Lent 10 XLM, took back 4, then the rest. Borrowing with nothing pledged was refused | 14 of 14 | 11 of 11 |
| R05 Circle to Arc and back | 1 USDC left, and came home less the delivery fee. A changed message and a second delivery were both refused | 11 of 11 | 19 of 19, on both networks |
| R06 x402 and MPP | One report and five readings bought. Paying less, paying twice and reusing an old promise all failed. Four readings on a tab took one transaction | 35 of 35 | 17 of 17 |
| R07 Private token | One holder paid another a secret amount. The receiver and one chosen reader could read it, and a stranger could not. Inventing money, changing the amount and using a proof twice were all refused | 35 of 35 | 22 of 22 |
| R08 Smart account | Opened with a passkey, never held XLM. An agent paid twice inside its limits. Everything else it tried was refused, and so was the lost phone | 23 of 23 | 28 of 28 |
| R09 Restricted asset | Only approved holders could receive, a frozen one could not send, and the approved one could get out | 12 of 12 | 17 of 17 |

| Check | Found | How |
|---|---|---|
| Killed while a dollar was between networks | The restarted server found it and saw it arrive. Nothing was sent twice | Killed on purpose |
| Killed with a tab open | Restarted, and the shop closed the abandoned tab by itself: it took 0.03 for three readings, and the other 0.07 went back to the buyer | Killed on purpose |
| Killed with a private payment on its way | The restarted server looked it up, confirmed it, and sent nothing again. The trip is marked as interrupted | Killed on purpose |
| The internet went away for about 20 minutes | Nobody planned this one. The public dollar said "unknown", not "stopped". A payment with no answer was kept for looking up, not sent again | Watched as it happened, 23 Dec 2026 |
| Weakened on purpose, 23 ways | All 23 were noticed by the tests | Each change was undone |
| The rules that judge private proofs | The contract on Stellar holds the same three checking keys that OpenZeppelin published | R07, first step |
| A leak planted in the R07 report, and a swapped data file | Both were stopped | Planted on purpose |
| Tests | 135 of 135, and 36 of 36 for the contracts | `pnpm test`, `pnpm test:contracts` |
| Real dollar coins, read-only | The real MGUSD had 26 holders. A copy with the same name, not from that issuer, had 1,215 | R02, looked at on 23 Dec 2026 |

**Bugs found by running it**
- A slow connection made our own test prices go stale, and the public lap blamed the route: it said "stopped" when nothing was wrong with the exchange. Prices are now aged from when they were set, missing prices count as our fault, and trips use another connection so they cannot slow the lap down.
- The shop misread which coin a payment was in, so it would have turned honest buyers away.
- A good Blend withdrawal failed because other people used the pool between our estimate and our turn. Every transaction now has some room to spare.
- The network silently dropped a transaction. The same signed one is now sent again, which cannot pay twice.
- A rename left the `killed-worker` experiment unable to start its own job. No test noticed. It was found by reading the change, fixed, and run again: 11 of 11.
- The first leak check in R07 found a planted secret only after it had been written in the report. Secrets are now blocked before anything is written.
- A second trip had to wait two minutes for the first one's accounts. They are now given back at the end.
- Stellar's released payment library (0.7.1) cannot read today's ledgers and refuses every promise on a tab. This was already known: it is fixed in its source, but not released. We do that one check ourselves.

**Limits**
- If the answer to a single MPP payment is lost, the buyer cannot ask for it again. With x402 they can.
- Test prices are not real prices. One dollar came back as 18 and another as 4. That says nothing about profit.
- There is no usable euro on the test exchange, so R02 says that part was not done.
- In R06 we are both the shop and the buyer. It proves that the payments work, not that anyone wants to buy.
- R07 hides only the amount. Who paid whom, when, and what goes in and out are public. A named auditor can read every amount. Here that is us, with a key made for the trip and then forgotten.
- In R07, strangers can look up the payment and the refused copy. The three refused cheats were asked of the contract but never sent. That the secret amount was read correctly is only our word.
- The private token is a preview. We have not seen an audit of the library, and it should not hold real money. Its author put the contracts on the test network. Their checking keys match OpenZeppelin's, but we did not rebuild the contracts from source.
- The passkeys are software, not a phone. Stellar does not check which website a passkey belongs to. The phone and the browser do.
- Whoever holds the recovery key can let themselves in, and could then spend.
- The payment channel, the smart account library and our two new contracts have not been audited.
- Circle approves every crossing, and x402 payments go through a public service. Either one can stop.
- We never bought or held the real funds in R09. Selling on an exchange is not the same as the fund paying you back.
- For PYUSD, YLDS and BENJI we have only the issuer's own word for who they are.

### Real swaps, and one of them run again, 28 Dec 2026

We read the swaps of seven days from Stellar's own records, and compared each with what the same money was worth on Stellar's own exchange in the three nearest five minutes that had a price, taking the lowest. They are other people's swaps. We sent nothing.

| Question | Answer | How |
|---|---|---|
| How many swaps were there? | 33,781 at Soroswap and Aquarius between 21 and 28 December. 26,599 were steps of longer trades, and 5,473 of coins we do not follow. The other 1,709 were checked | `evidence/swaps/2026-12-28-week.json` |
| How many lost 0.5% or more, and at least ten cents? | 15 of 928 at Soroswap, none of 781 at Aquarius. $40.94 together. The 12 largest, $40.18, were all sent from one account | The same file, and each transaction's sender on Horizon |
| The largest | 24 December, 21:36:57 UTC. 383.8130228 EURC brought 388.3502152 USDC, and were worth 409.6266746. $21.28 or 5.19% less. The payer's own minimum was 387.1851606 | `pnpm orbit swaps verify`: 7 of 7 confirmed |
| Was the better price really to be had? | Yes. In the same ledger another account bought 369.73 EURC for 375.6461199 USDC and sold them for 394.3223755 USDC in one transaction | `evidence/swaps/2026-12-24.json` |
| Our first rule was wrong | It took the middle of three prices. While XLM was moving, that called an honest swap at Aquarius a loss of $15. Now the lowest of the three counts | `packages/mirror/test/swaps.test.ts` |
| Did it happen to that account only once? | No. From 8 October to 29 December it made 322 swaps, worth $43,871.76. 47 lost at least 0.5% and ten cents, $210.94 together. That is its last 1,000 operations, so there may be more before. The record is what our server answered at `/v1/accounts/{who}/swaps`. The command reads fewer old prices at once, so it goes back less far | `evidence/swaps/2026-12-29-one-account.json` |
| What counts as a swap of an account | A payment that changes the coin, or a call to a contract that names itself a swap. Borrowing against a coin looks the same from outside, so it does not count | `packages/mirror/test/account.test.ts` |
| The same swap with test money | Soroswap's own code with the same amounts in it paid 388.3502152 again. The minimum let it through. Our guard refused it with code 14, and the place next door paid 408.241538. 7 of 7 checks, 20 of 20 look-ups on Stellar | `evidence/experiments/real-swap` |
| What is ours in it | The coins, both price feeds and the place next door, set to what Stellar's own exchange paid in those minutes | The report says so too |

## Open prerequisites
- None on 23 December but hosting. That was settled [two days later](#on-a-public-server-25-dec-2026).

### The Full Orbit, your own amount, and alerts, 24 Dec 2026

All on the test network, with test money, through our own server.

**The Full Orbit.** One dollar goes through Stellar's exchange, the guard and Soroswap, Blend, and Circle's bridge to Arc and back. Each app gets the dollar that the one before gave back. Eight more trials run beside it, with money of their own.

| Run | Result | Looked up afterwards |
|---|---|---|
| `evidence/orbits/84cb8513-02fb-4ffa-9d6f-6151034ec746` | 12 of 12 finished in under five minutes. 1 set off and 0.924185 came home. The bridge's delivery fee took the rest | 233 of 233 |
| `evidence/orbits/75ec425d-48c4-4217-aa2f-65636b223e26` | 11 of 12. One trial broke off because of a fault of ours, now fixed | 229 of 229 |
| `evidence/orbits/8c7f83d5-667c-4f70-978b-94c49c71d0c6` | 0 of 12, on purpose. The public dollar was stuck, so nothing set off | 11 of 11 |

**Your own amount.** You give an amount. We copy what each place offers onto fresh test pools, show what the guard says to each, and trade only where you approve, never for less than you approved.

| Choice | The first place | Where it was approved |
|---|---|---|
| 10,000 through our own pools (`evidence/plans/97a059bb-4053-4736-9500-ef6bb246d6aa`) | Refused with code 14. It would have paid about 9,041 | About 9,872 |
| 1 in February's empty market (`evidence/plans/7b30043d-fad6-413e-bf70-3b6d052f7668`) | It would have paid 0.0093 | 0.9419 |
| 100 USDC into XLM, at that moment's real offers (`evidence/plans/0b27854f-aef6-405a-9842-76f22e55e541`) | Allowed | The same place |

| Check | Found | How |
|---|---|---|
| A pool broken in secret, with someone listening | Named 23 seconds later, against 13 the first time. The listener heard that it had started, and after the repair that it was over. Both signatures checked | `break-drill.ts` with `pnpm orbit listen` |
| Alerts cannot be aimed inside a network | Private addresses are refused however they are written, also when a name leads to one, and redirects are never followed | `packages/alerts/test` |
| Server killed in the middle of a Full Orbit | The restarted server looked up every payment it had sent, finished the trips it could, and closed the rest as "could not finish" | Killed on purpose |
| Calling it off | Only its owner can, and only before a trip sets off. A Full Orbit starts nothing more | Tried live |
| Tests | 175 of 175 pass | `pnpm test` |

**Bugs found by running it**
- After the kill, the report said the dollar came home, though it was with a trip that broke off. It now says that nobody knows. Our checker rejects that old receipt, so it is not published.
- Dollars on Arc were counted with seven decimals instead of six. The first Full Orbit's receipt was wrong for that reason, and is not published either.
- Some provider machines lag behind and do not know a new account yet. We took that for a refusal, which broke off one trial. The same mistake could have called a payment refused when it had landed. It is now sent again as the same bytes and looked up.

**Limits**
- Only four trips share the one dollar. The others need coins of their own.
- Test prices are not real. Changing the test dollar gave back more than one, so the extra was set aside and never carried on.
- "Your own amount" copies the offers for that one amount, not the whole market behind them.
- Alerts have only been heard on the same computer.

### The website, and a copy that sets itself up, 24 Dec 2026

The website shows what the API says. It holds no figures of its own.

| Check | Found | How |
|---|---|---|
| A new copy, with none of our keys and no Rust | Made its own 11 accounts, 3 pools and other contracts in about 1 minute 45 seconds, from code already on the network. The first dollar then came home | A fresh clone, `pnpm install`, `pnpm start` |
| The Full Orbit on that copy | 12 of 12 in about five minutes. 1 set off and 0.742101 came home. The bridge's delivery fee took most of the rest. 233 of 233 checks agreed | `pnpm orbit full`, then `full verify` |
| A pool that cheats, on that copy | 7 of 7 checks | `pnpm orbit experiment --scenario poor-execution` |
| Whose receipt it is | The copy accepts its own receipts and ours, and says which is which. Our checker refuses the copy's signature | Tried both ways |
| The Full Orbit started from a phone-sized page | 12 of 12. 1 set off and 0.872562 came home. The downloaded receipt opened cleanly, with 233 of 233 checks agreeing | Clicked through at 375 pixels wide |
| Your own amount, from the page | 2,500 planned, approved and traded. 2,486.2979 arrived | Clicked through |
| No 3D graphics, less motion, keyboard only, server gone | Still pictures; a calm page; every control reachable; "Signal lost" with a way to try again | Tried each |
| Tests | 206 of 206 pass | `pnpm test` |

**Bugs found by running it**
- A fresh copy could show old results but not send a dollar, because the committed addresses belong to our keys. It now makes its own.
- A few seconds without internet broke four trips of a Full Orbit, and the page blamed the guard. Requests that never left are now sent again, and our own faults are named as ours.
- Starting Halley twice in one folder damaged its database, because nothing stopped two programs from writing to it. We repaired ours from its own log, with nothing missing that we could find. A second start is now refused.
- The page promised a lap in 25 seconds. Lately they take 20 to 55, so it now says what they usually take.

**Limits**
- The phone sizes were tried in a desktop browser, not on a real phone.
- There was no public link until [25 December](#on-a-public-server-25-dec-2026).
- A copy's receipt is signed by that copy. It proves nothing about who runs it, but its transactions are on the public record.

### Trying to break Halley itself, 24 Dec 2026

All of this ran on one laptop, against the test network. The drills had a copy of their own, so that the public lap was left alone.

| Check | Found | How |
|---|---|---|
| Killed at random, 6 times, with dollars on their way. Then no internet for 20 and for 90 seconds | 26 dollars sent. 42 transactions in our books and 42 on Stellar. Nothing was paid twice, and none was unknown. Every dollar that travelled without internet still came home | `docs/trouble.json`, made by `trouble-drill.ts` |
| Ready again after a kill | 13 to 24 seconds five times, 100 seconds once | Same file |
| A dollar killed between Stellar and Arc, then the database put back to a copy from before it left | It was found, and delivered to Arc in 16 seconds. A second try had nothing left to do | `backup`, `restore`, `reconcile` |
| Stellar wipes its test network, acted out with new keys and records from "the future" | The old records were set aside, and everything was made again. First dollar home after 3 minutes 27 seconds | Started on a prepared copy |
| The same, with none of our contract code on the network and no Soroswap | The code was put back from this repository. First dollar home after 3 minutes 28 seconds | Same |
| One of the three reporters' keys is lost | The third stepped in, and the lap was still reported on Stellar | The key was replaced by one that nobody knows |
| One single unit goes missing from a lap | No other lap leaves, the page and the alerts say why, and only a person can let them go on | Tests |
| 200 people watching and 30 sending at once | For 95 of 100, the page answered within 0.44 s and "Send it" within 0.09 s. 28 dollars came home and none failed | `load-drill.ts` |
| Attacks: huge or broken requests, made-up addresses, other visitors' trips, database text, paths to our keys | All refused | `apps/api/test/attacks.test.ts` |
| Amounts chosen at random, thousands of times, with three different seeds | No trade ever took value out of a pool, and no limit was wrong by even one unit | `packages/market/test/random.test.ts` |
| Keys and passwords in everything ever committed | None. A planted one was found | `pnpm check:secrets` |
| Every page, light and dark, phone and desktop, by the keyboard and by a rule checker | 2,176 checks, no problem left. Lowest contrast of words over the sky is 7.7 to 1 | `pnpm check:access`. Faults planted on purpose were all found |
| Strangers with an empty browser, sending a dollar of their own | 20 of 20 saw it come home and had its receipt checked. Half saw live news within 1.8 s, 95 of 100 within 3.3 s. "Send it" was answered within 0.9 s for 95 of 100. Half were home within 34 s, and one took 4 and a half minutes, for the reason below | The website of 24 December, by `pnpm check:visits` |

**Bugs found by running it**
- After a crash, new laps waited 2 to 3 minutes for the old ones to be looked up. They now start at once, and the looking up goes on beside them.
- We held three reporters' keys but only ever used two, so losing one of those would have ended the reports. Any two now do.
- On the front page, the Tab key led to buttons that were below the edge of the screen, because the words move while the page glides. The page now goes to them.
- Building the sky froze the page for 3.7 seconds, before the visitor could read where the dollar is. That now comes first, after about 1.6 seconds, and the longest freeze is under 0.6.
- The report once said that 115% of the due laps got home. It had counted laps that nobody had asked for.
- One visitor's dollar took 4 and a half minutes. Our question to the test network's server got no answer, and nothing told us to ask again. We now ask again after 15 seconds. The visits were not repeated after that fix.
- 48 known flaws in libraries we use, all in code that others wrote. Fixed by moving to newer versions.

**Limits**
- Kills are followed by "could not finish" for the dollars on their way. They are looked up and never sent again, but they do not fly on.
- The loads came from the same computer as the server, so they say nothing about a real internet line.
- All three reporters are ours. A lost key cannot be replaced in the same registry: that takes a new one.
- The lap record keeps a first signature for only 720 ledgers, about an hour, although a report may be valid for up to 17,280. If the second reporter signs later than that, the first has to sign once more. Ours sign one right after the other. Only a new contract can change this.
- The visits used Chrome in phone and desktop sizes, not real phones. Slow lines were imitated.
- A rule checker finds only part of what can trouble people who use a screen reader. No such person has tried it yet.
- Nobody outside has checked our contracts.

### A real dollar, rehearsed and not sent, 24 Dec 2026

Real money is off. This version has no signer for the real network and nothing that could send there. [How it works, and what is missing](real-money.md).

| Check | Found | How |
|---|---|---|
| One real dollar's lap, at the prices of that moment | $1 would have come home as $0.9989. The payment allows a loss of one cent at most, and a fee of 0.01 XLM at most | `evidence/real-money/2026-12-24-rehearsal.json`. Worked out from live offers: Stellar has no trial run for this kind of payment |
| May it fly? | No. As shipped there are more than 20 reasons against it. With rules written for that one lap, nobody has approved them and no account was given | Same file |
| Trying to send it anyway | Stopped three times: no signer for the real network, the test signer refuses it, and the connection only asks questions | Same file. We also logged every request of one rehearsal: 12 questions and 11 web reads, and none that sends |
| Has the real network ever seen that payment? | No | `mainnet verify`, which asks the public record |
| The same code, flown with test money | 16 of 16 as they should. One lap home, one followed home after a crash, one undone by Stellar when the market fell 8%, and 12 refusals in which nothing moved | `evidence/real-money/2026-12-24-testnet.json`, looked up again with `mainnet verify` |
| Do the tests notice a missing rule? | We switched off 77 checks, one at a time. The first round found rules that no test covered. Each now has one, and all 77 are noticed | In a separate copy |

**Bugs found by attacking it**
- Deleting the books would have wiped out past losses and freed a used approval. The rules now name the books and the account's own payment number, which only Stellar can change.
- What was seen in the market was not fully covered by the operator's signature. Now every word of it is.
- A computer with a wrong clock could have brought an expired approval back to life. The clock is now compared with the network's.
- New rules could have shortened the wait between laps. The wait now counts every lap.
- Our older sending code had one flaw too. After an outage of several days, "the server does not know this payment" would have been read as "it never happened". It now stops and says that it cannot tell.

**Limits**
- The test flight uses a dollar we issue ourselves and offers we placed ourselves. It shows that the code works, not what the real market would do.
- Nobody but the author has read this code.
- The result of a lap is confirmed by one provider. A real one should have two.

### On computers that had never seen it, 24 Dec 2026

| Check | Found | How |
|---|---|---|
| A clean copy on Linux, macOS and Windows | 8 of 8 steps on each. Its own test accounts were made in 97 to 101 seconds, then two visitors sent dollars home, a receipt was checked, a pool was broken on purpose, and a trip went through Soroswap | [Linux](fresh-copies/linux.json), [macOS](fresh-copies/macos.json), [Windows](fresh-copies/windows.json), made by `.github/workflows/fresh-copy.yml` |
| Every page, checked in a browser on each | 1,987 to 1,989 checks, no problem | The last step of the same reports |
| In a container | Started with an empty disk, sent a dollar home, and remembered it after a restart | The `container` job of the same workflow |
| Is the code on the network really this code? | Yes, for all 11 contracts we built. On Linux two come out with the same functions in another order. Our tool allows for that, and still notices every single changed byte we tried | `pnpm testnet:verify --built`, `apps/cli/test/wasm.test.ts` |
| Every push | Types, style, tests, contracts, known holes in what we use, and leaked keys, with no key on the computer that checks | `.github/workflows/checks.yml` |
| With no internet at all | The three sizes, the February incident, our contracts and every saved receipt still check out. The program blocks its own network first | `pnpm demo:offline` |

**Bugs found this way**
- The first Windows try failed. That computer had no graphics card, so drawing the sky used all of its processor. One visitor waited 71 seconds and was dropped. The page now notices, draws only when something changes, and rests in between.
- The first long run lost 10 of its 49 laps, all because of us, while our internet kept failing. A lap gave up after about a minute of silence, and at once after a blank answer. It now waits up to three minutes. We stopped that run, [kept its record](first-long-run.md) and began again.
- On the same bad internet, `pnpm check` called 14 good receipts false, because it could not look them up. It now says "cannot tell", and only a receipt that Stellar contradicts is a failure.

### On a public server, 25 Dec 2026

[The public copy](https://gethalley.up.railway.app) runs on Railway, on a trial plan: 1 GB of memory and a disk of 454 MB. It made its own accounts and pools there, and signs with a key that we do not have.

| Check | Found | How |
|---|---|---|
| From an empty disk to the first dollar | 90 seconds | The first start, 01:53 UTC |
| Its first laps by itself | 27 of 27 that were due came home, half of them within 19 seconds. One transaction usually settled in 4.2 seconds | `pnpm orbit operations --server` with the address |
| Every trip through real apps, started by a visitor | 8 of 8 finished, in 29 to 98 seconds. A Full Orbit took 201 seconds, 12 of 12 parts | `/v1/routes`. The Full Orbit's receipt is in `evidence/orbits/42498130-6053-4070-ac0b-f1ac444034f9` |
| Someone who claims to be somebody else each time | 13 tries with made-up addresses. Stopped after 10, as one visitor would be | `VISITOR_HEADER`, tried from outside |
| Asking for our keys, settings and database | "There is nothing here", or refused | Tried from outside |
| An update while a dollar is flying | No answer for 45 seconds. Then the same addresses, laps and receipts. That one payment had landed, was looked up and not sent again, and its lap was closed as "could not finish" | One update, watched from outside |
| A full day, 25 Dec 15:55 to 26 Dec 15:55 UTC, on one version that nobody touched | 288 of 288 laps that were due came home, and 23 of 23 Full Orbits. None failed, for any reason. 2,231 transactions were sent, and none was lost | [The whole record](first-public-day.md), `evidence/runs/public-2026-12-26.json` |
| The update right after that day, 26 Dec 16:04 UTC | It cut off a Full Orbit while its dollar crossed to Arc. That trip is closed as our fault. The dollar [reached our account on Arc](https://testnet.arcscan.app/tx/0x10cfa20a243cba0cd97900cdd5789445990ac19deecf7cf75ad9ddb477c90a6c) and stayed there. Halley finishes a crossing that was cut off, but does not start the way back again. The next Full Orbit went through. An update at 22:04 UTC cut off another one at the same place | `/v1/crossings` |

The first day showed us what a small server that never stops needs. We fixed all of this on a copy on another computer first.

| Check | Found | How |
|---|---|---|
| A month on its small disk | With 388 laps and 34 Full Orbits a day, it never held more than 276 of 434 MB, and 159 MB were free on day 30. Without the clean-up, the same test is full on day 2 | `node apps/cli/src/month-drill.ts`, and once more with `--no-clean-up` |
| Old receipts are packed, and must come back exactly | 691 real runs and 68 trials gave the same answers before and after, byte for byte. What those runs left behind shrank from 17 MB to 2 | A real database, asked everything, packed, and asked again |
| A Full Orbit by itself | One every ten minutes for two hours: 12 of 12 came home, in 4 to 7 minutes. 142 of their 144 parts finished. The other two were our fault, the last bug below | A copy of the server, `ORBIT_EVERY_MINUTES=10` |
| The internet goes away | The power failed where our own computer is, and it had no internet for 29 minutes, from 06:08 to 06:37 UTC. The five laps that left there meanwhile failed, and each said that Stellar gave no answer for 180 seconds. Two Full Orbits already on their way waited, and came home with 12 of 12 parts after 29 and 35 minutes. The public copy is somewhere else: 24 of its 24 laps in those two hours came home | Not planned. `pnpm orbit operations` on each copy, and Windows' own log of the Wi-Fi |
| Is anyone kept waiting while the first Full Orbit loads? | 833 questions were asked meanwhile. Half were answered within 7 ms, 95 in 100 within 31 ms, and the slowest took 0.4 s | One question after another, on that copy |
| A line that says nothing for 70 seconds, while a lap asks our guard | The old code dropped the lap. The new code set new prices, asked again and brought the dollar home | Real laps on Stellar's test network. We did not keep the transaction, so this is our word only |
| The same just before the last trade, which must be refused | The old code called the lap complete on a "no" with code 12, our own old prices. The new code asked again and got code 14, too much would be lost | Real laps on Stellar's test network. No transaction was kept, so our word only |
| Our receipts in January, when Stellar's servers have forgotten the reasons | All 34 receipts in this repository hold, and nothing is called wrong. With the code of that morning, the first check in our README failed there, because it called a refusal missing | The real public record, with only those answers taken away |
| A server that takes a payment and never passes it on | The old code gave it to the same server 27 times and gave up after 223 seconds. The new code also gives it to Stellar's other public server: landed after 15 seconds | Stellar's test network, behind a server of ours that loses payments. No transaction was kept, so our word only |
| Would our tests notice a mistake? | 78 faults planted one at a time in the clean-up, the statistics, the signing, who gets the blame, and asking again. Twelve got through at first. After new tests and one needless line less, none did | Each rule taken out or changed |
| Would our tests notice a mistake in the contracts and the money code? | 1,636 small mistakes planted one at a time. 46 cannot matter, each with its reason. Of the other 1,590, 1,588 were noticed. The two that were not are written down. Many of the tests were written after the first runs had shown what was missing. Laps, database, website and server are not covered | `pnpm check:mistakes`. The table is in [planted-mistakes.md](planted-mistakes.md) |

**Bugs found by running it**
- The disk would have been full within days. Every run left about 25 kB for good, a Full Orbit leaves thirteen of them, and the copies of the database took as much again.
- The first Full Orbit after a start stopped the whole server for over five seconds, while two libraries loaded. They now load before it opens its doors.
- Copying the database held everyone up for five seconds and took 300 MB of memory, once the database was 170 MB large. The server has 1 GB. It is now 1.3 seconds and 120 MB.
- Payments that a trip sends to be turned down were counted as failures. They now have a count of their own.
- A receipt from the public link was a stranger's to every other copy. Its addresses are now in the repository.
- That half hour ended one Full Orbit, and another had ended in the same way shortly before. Both asked the real network for prices or coins only once, and one of them blamed the coin. They now ask for up to three minutes, and call it our fault if that is not enough.
- One trip dropped its payments on a tab, because Stellar's payment library stops waiting for a silent server after ten seconds. It now waits as long as a lap does. That library and the private one also went around our own patience with dropped connections. They no longer do.
- When a page's answer arrived, its title was replaced, and someone using only a keyboard lost their place. The keyboard now follows the title.
- Twice, Stellar's test server took 38 and 73 seconds to answer while a payment was being prepared. Its 60 seconds were already running, so it was sent too late and that trip was dropped. The minute now starts at the signing.
- The worst one: on a slow line we blamed others for our own delay. One lap named an exchange, one trip named Soroswap, and three trials said that a check did not match. Our guard takes no price older than 60 seconds, and ours were 65 and 70 when it was asked. It said so, and we had thrown its reason away. A refusal is now read in the words of the contract that gave it, and an answer that came too late is our fault.
- x402's payment service twice accepted a payment that never arrived. Our shop threw its reason away and only waited, and our buyer gave up after 104 and 94 seconds. The shop now asks it to send the same payment again, up to five times, and keeps the reason. Stellar takes one approval only once, so nothing can be paid twice. Only when an approval has run out does the buyer sign another, up to three times. Minutes after that update the service timed out again (504), on the first of four trips, and that trip finished all the same.
- On a line that slow, one approval had run out before x402's own library had finished signing it. Nobody had seen it, so it is now signed again.
- Every lap ends with a trade that is far too large, and our guard must refuse it. We never looked at the reason. In 4 of 538 laps that we had kept, it only said that our own prices were too old, which proves nothing about size, and we had counted them as right. Now only the right reason counts. All 162 on this link had the right one, counted on Stellar itself.
- When our own prices got too old before anything was sent, a lap was given up. It now sets new ones and asks again, up to three times. So do the trials, and the trip that our guard decides about.
- When Circle's Arc network did not answer, the reason we showed was our whole raw request. It now says in a few words who was silent, and Arc's own record decides whether a payment left when the answer to sending it was lost.

- Why a trade was refused could only be asked for about a week. So from 30 December our own checks would have called good receipts wrong. Stellar's ledger does keep a fingerprint of what a contract answered, for good. Receipts now carry that answer word for word, and anyone can hold it against the ledger, also in the browser.
- The check of a lap's receipt saw that the last trade had moved nothing, but never asked why it was refused. Now it must have been for losing too much.
- On the website, the trial about a lost answer had lost nothing since the day before. Our server asks again when a line breaks, so the answer got through and the trial said "not as expected". We found it by starting trials as a visitor does.
- A trial could freeze for good, and then nobody else could start one. Our time limit struck when a compressed answer had arrived but was not unpacked yet, and Node's own `fetch` never came back. Node knew this fault and cured it in 22.23.4: a small program hangs 10 times out of 10 on 22.21.0, and never on 22.23.4. Every question of ours now ends when its time is up, on any version, and `pnpm run doctor` tells you if yours is an older one.
- One trip asked Soroswap and our own adapter for the price of the same pool. A stranger traded in between, and Halley named Soroswap. Both answers must now be about the same ledger.

**Limits**
- It is one small server on a trial plan. If it is down, so is the link.
- An update still cuts off a dollar on its way. Its money is found again, but the lap counts as not finished.

### Counting ourselves, and what went wrong, 26 Dec 2026

| Item | Found | How |
|---|---|---|
| Every lap of the public copy, counted from Stellar alone, 26 Dec 15:57 UTC | 535 dollars left, 534 came home, 1 did not. The missing one was a visitor's, on 25 Dec at 03:02:59 UTC. Our own update stopped our server while it was away, and the key of its account was only in memory, so nobody can bring it home | `pnpm orbit laps`, `evidence/recount/2026-12-26.json` |
| The same accident again, on purpose, with the new version | Server killed dead while the dollar was out. At the next start it was traded home, 20 ledgers after it had left. The receipt says that it came late and why: 9 of 9 confirmed | [Out](https://stellar.expert/explorer/testnet/tx/549d8a44e245227116cebf51371bf7ec3d58ffea100269760f5a22b136a87431), [home](https://stellar.expert/explorer/testnet/tx/7ba6da05b291f3461d7eae7f39e55c237b0606bf0db81aaea6aff66bfaab4532) |
| Once more, after joining it with everything else, killed in the second in which the trade out was sent | The next start asked Stellar about that trade first, then brought the dollar home, 110 seconds after it had left | [Out](https://stellar.expert/explorer/testnet/tx/7c23204433a231d55d7c633aeddbe1e15bdf275dc68aca0d7c7f46d05c54d634), [home](https://stellar.expert/explorer/testnet/tx/9147bf26d8b592d2387ca80f4011d4aae9bf90d082611ef6cc584b5b86a2863d) |
| Stellar goes silent right after a trade out landed | An earlier version of this repair lost the dollar for good. Now it is fetched home within the hour | `packages/routes/test/late.test.ts`, against a pretend Stellar |
| A program that hangs or is stuck in a loop | Its watchdog wrote one line and ended it with a failure. Shown on small programs with a short limit, not yet in a container | `apps/api/test/watchdog.test.ts` |

**Our own false alarm, 25 December 2026, 13:26 UTC.** We said that $10 would not get home by three currencies on the Stellar DEX. That was wrong. For small amounts the best way out went through XLM, so the best way on repeated a trade. We threw it away and priced a small pool instead, where $10 loses 3.37%. $1, $100, $1,000 and $10,000 got home in the same minute. We worked this out from the public record of trades, and one price in it is our estimate. Now a repeated trade is priced as a second one, and a "no" for a small amount is not believed while a larger one gets home. That incident was saved without its reason, and the page says so.

**What counts as a limit.** An amount that has not got home for a whole day, while less does, is shown as "Too small for this size" and is not an incident. Until we have watched for most of a day, we say that we cannot tell yet if it is new.

**What counts as a "no".** Only a contract's own error. Every other error in an answer is "cannot tell".

**Limits**
- A dollar that is still away a day after the last thing we learned about it is not tried again. It stays visible in `pnpm orbit laps` for as long as Stellar's server remembers, about 7 days.
- The count asks one public server of Stellar's. If that is silent, it says so and counts nothing.
- The warnings about Stellar standing still and about USDC leaving its dollar were tried with made-up answers. We have not seen either happen.
- The one-day rule and the 1% line for USDC are our own choice.

### The new website, 26 Dec 2026

The website was made again from nothing: one ring in place of the sky, the Earth and the coin. The rows of 24 December about visits and about words over the sky are about the old one.

| Check | Found | How |
|---|---|---|
| Old and new front page in turn, four times each, on this computer alone, with a phone's processor and a slow line imitated | It fetches 139 KB, before 402. The first words came after 1.9 to 3.6 s, before 3.4 to 3.9 | By hand, Chrome slowed down four times |
| Every page, light and dark, phone and desktop, by the keyboard and by a rule checker | 3,324 checks, no problem left. Lowest contrast of words over something drawn is 6.3 to 1 | `pnpm check:access` |
| Ten looks at the public front page, over the network | All ten came to life. At most 149 KB. The first words came after 3.6 to 9.1 s, on a very slow line | `pnpm check:visits --look` |
| A tap on the button before the page's program has arrived | It is kept: the visitor gets a copy | By hand, on the public copy |

**Limits**
- 20 whole visits on 26 December, 23:28 to 23:44 UTC, phone and laptop, four of them on a slow line: all 20 dollars came home. First words within 0.5 s for half and 1.2 s for 95 of 100, buttons ready after 1.7 s and 2.1 s, home after 28 s and 36 s, the slowest after 55 s. By `pnpm check:visits`. An earlier try was stopped after five visits, because our line had become too slow.
- 20 whole visits to the public link on 27 December, 02:55 to 03:05 UTC, with the moving page, phone and laptop, four of them on a slow line: all 20 dollars came home and all 20 receipts opened. First words within 1.6 s for half and 2 s for 95 of 100, buttons ready after 2.7 s and 3.2 s, home after 19 s and 22 s, the slowest after 23 s. `docs/visits.json`.
- 20 more on 27 December, from 05:50 UTC, from GitHub's computers and with the new front page (`.github/workflows/visits.yml`): all 20 dollars came home and all 20 receipts opened. First words after 0.2 s for half of them and 0.5 s at worst, buttons after 0.5 s and 0.7 s. On a slow line the buttons worked after 1.3 s. 168 KB. These are the numbers in `docs/visits.json`. The same page over a line that was losing packets took 2 to 5 s to show its first words.

### Broken in secret, 26 Dec 2026

Somebody takes a private copy of the route and breaks one of 12 things in it, or nothing, with a key that only they have. Their change goes straight to Stellar. Our server is not told what it was. Halley must name the place and the fault, sign that, and write its fingerprint on Stellar before it reads the change.

| Check | Found | How |
|---|---|---|
| Every kind of break once, and once nothing | 13 of 13 right. Half of the answers came within 5.5 seconds, the slowest took 30. That one was the copy in which nothing was broken, because Halley then flies twice more to be sure | `node exam.mjs --rounds 13 --ours` against our own computer. Saved in `evidence/exam/every-break.json` |
| The same 13, marked again on Stellar alone | 13 right, 0 wrong | `node exam.mjs --recheck evidence/exam/every-break.json`. It asks our server nothing |
| 65 rounds against the public copy, the list sealed beforehand | 56 right, 0 wrong, 9 not finished. Half of the answers came within 6 seconds, the slowest took 31. In the nine the line to our server or the server itself gave no answer. In eight of them nothing had been broken yet | The list, every round and the nine are in [evidence/exam](../evidence/exam/README.md). `node exam.mjs --recheck evidence/exam/announced-65.json` marks them on Stellar alone |
| A pool that pays only 0.3% less | Missed, as we say beforehand. We call half a percent or less too small to notice | By hand, on the website |
| What five ordinary checks saw | Each break was noticed by at least one of them. The two cheating pools were noticed only by the one that counts the coins at the end of a trial run | The page of each round |
| What it did to a payment that was already signed | With the two cheating pools it arrived and was short: 51.22 and 95.03 instead of about 99. Through the guard it was undone. In the other breaks ordinary protection was enough, or nothing was lost | The same pages |
| The public dollar, counted without us | 288 laps in 24 hours, 288 home. The longest gap was 7.1 minutes | `node exam.mjs --laps`. It reads the reports of the laps on Stellar, which our own three reporters sign |
| The same count a day later, 25 Dec 23:35 to 26 Dec 23:30 UTC, while we updated the server six times | 288 laps, 288 home. The longest gap was 5.3 minutes. Of the 24 long trips in that time 22 came home, and our updates cut off the other two | `node exam.mjs --laps`. The long trips: `/v1/operations?from=2026-12-25T23:35:00Z` |

**Limits**
- We made all these changes ourselves. With 0 wrong of 56, the true share of wrong answers can still be up to about 5%.
- On the public score, round `e53d4b77` of 26 December stands under visitors. It was our own test of the new website. Since then our browsers say that they are ours.
- The copies are ours, and so are the coins in them. A visitor chooses from our list and cannot invent a fault of their own.
- A real pool can cheat in ways that are not on the list.

### A quantum-safe stamp for receipts, 27 Dec 2026

Protocol 30 lets a contract check ML-DSA-65, a signature made to hold against quantum computers. Halley signs the receipts of visitors' dollars and of the hourly trips with such a key as well, and the contract [`receipt-notary`](../contracts/receipt-notary/src/lib.rs) checks it and writes down when. It has no owner, and any other project can use it.

| Check | Found | How |
|---|---|---|
| The contract, on the test network | `CBBTLJGXWZ27Y3NNYDEG35VTFP3NCYTOHVSJ6DQGAEPMJ3HYGDBBELP4` runs the code in this repo | `pnpm testnet:verify` |
| A signature made by our JavaScript, checked by the contract | It is taken. One changed bit, another receipt or another key, and it is refused | `cargo test -p contract-tests --test notary` |
| A dollar sent by a visitor on this computer | Stamped 11 seconds after it was home, in ledger 6461627 | Receipt `c01e39bd-19fa-4c51-b055-d458b203f372`, transaction `6e9fc3a93c322dbe0befbec9352263aa966f5d11d6f13c5d3a7597633d53aaed` |
| What one stamp costs | 0.0111093 test XLM | The first eight in a row, on the public record |

### Checking a payout, 27 Dec 2026

We kept [one complete test](../evidence/exam/pool-c.json) from our own public copy. It is separate from the scheduled trials. Pool C pays less by design. ODEUR and ODUSD are our test tokens.

| Question | Evidence |
|---|---|
| What was quoted? | The simulated output for 100 ODEUR was 99.4029833 ODUSD. The two calls have the same 98.9059684 ODUSD minimum. |
| What happened? | The guarded swap failed. The direct swap transferred 100 ODEUR to Pool C and 74.5507613 ODUSD to the payer. The treasury recorded no trade. [Six transaction links](proof.md#the-pool-c-test-on-stellar). |
| When did Halley answer? | The change closed at 05:35:55 UTC. The saved answer is timestamped 05:36:01.653 UTC by the server. The answer fingerprint and direct swap are in ledger 6465222, in that order. These times measure the diagnosis, excluding setup. Stellar shows publication order. The server’s first read of the change is unknowable from the ledger. |
| Which other check caught it? | Of five checks after the change, only the simulation that counted balances raised the alarm. A native strict-send payment also enforces its own minimum. |
| How do I check it? | `node exam.mjs --recheck evidence/exam/pool-c.json` checks the change, refused lap, recorded answer, swap inputs and transfers against testnet. The amount quoted before the change and the guard error code come from the saved run. |
| What did a real payout quote look like? | On [26 December at 14:37 UTC](../evidence/mainnet/2026-12-26-send-go.json), the best of three offers for 1,000 USDC was 936.5104638 EURC and the lowest 831.4625058 EURC. The spread was 105.047958 EURC. These are expired mainnet quotes. No money moved. |

The website now labels the 25 December three-currency alert as our calculation error. The original record is unchanged. A missing quote is left out of the spread and shown separately.

**Two sizes, same second.** We asked the public service for [two USDC to EURC quotes](../evidence/mainnet/2026-12-27-payouts.json) at 17:16:38 UTC on 27 December. Both replies name 66220063 as the oldest ledger and use a 0.5% limit below the reference price. For 1,000 USDC the best offer was 936.5874955 EURC on the Stellar DEX. The minimum returned was 929.9454699 EURC. For 1,000,000 USDC the best of the three offers was 195189.0099493 EURC on Aquarius, outside the limit. We asked for quotes only. This was our own comparison.

### Starting a clean copy, 27 Dec 2026

We made a local Git clone of commit `0853994` on Windows with no Halley data. Node 22.21.0 and pnpm 10.24.0 installed the locked dependencies, built the site and client, and ran 27 focused tests. All 27 passed. The package cache was warm. The source was private, so we didn’t test an anonymous GitHub clone.

We ran the doctor and started the API on 127.0.0.1 port 8894 at 16:54:04 UTC. We left five-minute laps on and turned off hourly trips, ready copies, the mainnet watch and backups for this test. Setup finished at 16:57:16 UTC. We checked the status every 20 seconds and saw the first completed lap at 16:58:05 UTC.

| Testnet leg | Ledger | Amount received |
|---|---|---|
| [Out](https://stellar.expert/explorer/testnet/tx/e8aebacc1ac2f16ada753084eec1e484e3fa3634f4a529906c8256f5a05bf78c) | 6473399 | 0.9969900 ODEUR |
| [Home](https://stellar.expert/explorer/testnet/tx/1c81ecc5fd4ce288b61377113e0383ee55eaa87d489f862a8fcb92a84938ac75) | 6473400 | 0.9939980 ODUSD |

Amounts come from the local receipt for run `d24b7720-5f24-4887-8fb4-0bc58e019527`. Stellar confirmed both transactions and ledger numbers. The starting amount was 1 ODUSD. A lap counts as home when the return meets the route’s limits.

### Repeating the schedule, 27 Dec 2026

The [original 65, repeat and recovery](../evidence/exam/README.md#the-repeat-on-27-december) are separate team tests. The first schedule was public when we repeated it. The repeat had 34 correct answers including three healthy controls, zero wrong and 31 unfinished when DNS failed. We checked the 34th answer after reconnecting. The separate recovery of the unstarted cases produced 30 correct answers including two controls, zero wrong and one timeout. Neither attempt replaces the original result. We found that the runner could use up the rest of a saved list during an outage and changed it to pause after saving the failed case.
