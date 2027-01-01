# The proof, and how to check it

`exam.mjs` is a standalone Node script in this repository. It can run a new test or check saved results against Stellar’s public records. It checks the order within a ledger too.

```sh
node exam.mjs                                              # one new round on the public copy
node exam.mjs --laps                                       # rolling 24 hours of test laps
node exam.mjs --recheck evidence/exam/announced-65.json     # all 65, including unfinished rounds
```

| Test | Result | How to read it |
|---|---|---|
| [One of each case](../evidence/exam/every-break.json) | 13 right out of 13 | Twelve faults and one healthy route. This is the short check. |
| [Schedule announced in advance](../evidence/exam/README.md) | 56 right out of 65, 0 wrong, 9 unfinished | We got 53 faults and 3 healthy controls right. In eight rounds we couldn’t get a copy. In another we lost contact after making the change. Median time from change to answer was six seconds among completed rounds. |
| [Repeat on 27 December](../evidence/exam/README.md#the-repeat-on-27-december) | 34 right, 0 wrong, 31 unfinished | Our connection failed. In a separate run of the 31 cases we couldn’t start, we got 30 right and one timed out. Both files are available. |

The recheck returns `0` if everything passed, `1` for a wrong result and `2` for incomplete evidence. **Expect exit 2 on the original 65.** We ran these tests ourselves. A fresh round on your own machine is a good way to check our work.

![A standalone check: the test dollar was frozen in secret, and Halley named it](pictures/exam.webp)

![A 24-hour check on 26 December counted 288 test laps home](pictures/laps.webp)

## How a false alert made our prices better

At 13:26 UTC on 25 December, Halley flagged a $10 round trip through three currencies on the Stellar DEX. We’d skipped a route because it used the same trade twice. That was our pricing mistake. We now price the second trade and check smaller amounts against larger ones. [What happened and how we fixed it](evidence-register.md#counting-ourselves-and-what-went-wrong-26-dec-2026).

## What a replay can tell us

On 22 February 2026, three loans went out against a distorted price. We replayed the original Stellar ledgers using only information available at each step.

| Rule evaluated at the relevant ledgers | Loans it would have stopped |
|---|---|
| Accept the latest price from one feed | 0 of 3 |
| Require two sources to agree within 1.5% | 3 of 3 |
| Check whether a dollar would come home | 3 of 3 |

The lap rule first called for a stop 10 minutes and 36 seconds before the first loan. In one 79-second stretch, a dollar would have come back as $0.0099. A five-minute schedule would have sampled that stretch for only 26% of possible start times. Timing matters. This was a replay.

[Play February, August or December](https://gethalley.up.railway.app/incidents). We designed some rules after we knew what happened. [The register labels each rule and compares the results](evidence-register.md#replaying-the-2026-incidents-23-dec-2026).

## One pool, two payments

We built a pool on **Stellar testnet** that can do exactly that. It quoted 99.40 test dollars for 100 test euros. We signed two orders with the same minimum, then changed the pool so it would pay 25% less.

| What we sent | What happened |
|---|---|
| [Straight to Pool C](https://stellar.expert/explorer/testnet/tx/e8c0ba1b711b029793e1ab463e644ed81642b9f87f2fe9a2fe65e9ae5f11252b) | Stellar recorded a successful swap. Only **74.55 test dollars** arrived. |
| [Through Halley’s guard](https://stellar.expert/explorer/testnet/tx/46e873a31b64db8499e79765f26375b45d12ef69b795f89879151647f4ffffe6) | The guard checked the balances inside the transaction. Stellar undid the swap. The payer kept **all 100 test euros**. |
| [A treasury checking the route](https://stellar.expert/explorer/testnet/tx/7462e7a37ad687cf32a7172574f67418aaeaf00610e746e23c9ecb83a3301f4a) | Halley’s test dollar had stopped at Pool C. The treasury read that result on Stellar and held off on its next trade. |

### Wouldn’t a minimum already cover this?

For a Stellar strict-send path payment, yes. Set `destMin`. A router can also find you a better quote. The issue here is trusting a contract to deliver what it quotes. [Our test pool](../contracts/lab-pool/src/lib.rs) checks the minimum against the quote, then sends less. Simulating balance changes catches it if the fault is already there. [The guard](../contracts/orbit-guard/src/lib.rs) checks what actually left and arrived when the swap runs.

We use our own lab tokens, ODEUR and ODUSD, for this test. **Mainnet is read-only.** A test lap tells you what happened on that test route. For a real payout, Halley checks live quotes separately and your payment has to enforce the minimum.

## Contracts
These are the public copy’s Stellar testnet addresses. Run `pnpm testnet:verify` to compare both [the public deployment](../config/testnet/public.json) and the original one with the saved contract code. After a fresh `pnpm contracts:build`, use `pnpm testnet:verify --built` to check the build against those files.

| Contract | What it does | On Stellar |
|---|---|---|
| [Lap record](../contracts/orbit-registry) | Keeps whether the dollar came home | [`CAH3…J2XZ`](https://stellar.expert/explorer/testnet/contract/CAH36YX7YUUX65Z5AZWSFKBWMPCJNWV4Z5LHHDF76MV4XEF32JZCJ2XZ) |
| [Guard](../contracts/orbit-guard) | Trades by the rules, or refuses and says why | [`CAIX…VSFR`](https://stellar.expert/explorer/testnet/contract/CAIXO46UAD7XDXXW3LUJRQD2Y6RGKFCLK53YDML4CK6A4L3HIXNSVSFR) |
| [Rules](../contracts/orbit-policy) | The limits. Every change is a new version | [`CD35…2L25`](https://stellar.expert/explorer/testnet/contract/CD35BZTC5TR6KKD5Y3MGWVAENGWXPUQBA4SO6UYQXYOBLVAPYRD22L25) |
| [Notary](../contracts/receipt-notary) | Checks a quantum-safe signature and stamps the receipt | [`CBBT…BELP4`](https://stellar.expert/explorer/testnet/contract/CBBTLJGXWZ27Y3NNYDEG35VTFP3NCYTOHVSJ6DQGAEPMJ3HYGDBBELP4) |
| [Treasury](../contracts/orbit-consumer) | A contract that asks the record first | [`CAFJ…O5KL`](https://stellar.expert/explorer/testnet/contract/CAFJCELYVQZJTTGHOMJDI3OYPV3ISSPXOZXRXQIAOFBMA2F5OXSLO5KL) |
| [Soroswap adapter](../contracts/soroswap-venue) | Lets the guard trade on Soroswap | [`CDUN…RRKB`](https://stellar.expert/explorer/testnet/contract/CDUNB37M5BRCPVIIHQDPK22ZNOLXWOD7E5RYD6TRWLY4Q5WYAFR6RRKB) |
| [Aquarius adapter](../contracts/aquarius-venue) | Lets the guard trade on Aquarius | [`CBTE…7NLT`](https://stellar.expert/explorer/testnet/contract/CBTEQESGNUA3V6RXA6SKXZ27WSVSECEK3MWJSRLW3ZNZIG2U2PUZ7NLT) |
| [Agent's limit](../contracts/agent-limit) | A daily spending limit for a program with a smart account | [`CC54…EONG`](https://stellar.expert/explorer/testnet/contract/CC54SNEHMV34MHDLQEYVHJN57RJOO3XNU5VZVGIYIMQNZUYTN6U5EONG) |

### Our guard on Aquarius

The pool is one of Aquarius's own on the test network. We asked it for a trade in both directions, with that minute's real prices beside it.

| What it offered | What our guard asked for | What happened |
|---|---|---|
| 2.56 XLM for 1 USDC | 8.90 XLM | [Refused](https://stellar.expert/explorer/testnet/tx/c24516c1f2c1590f37888ec36207bdb55e86f22ccf4892d57acdc37f03571d3f). No coins moved |
| 3.89 USDC for 10 XLM | 1.06 USDC | [Traded](https://stellar.expert/explorer/testnet/tx/27e2389e8ba559c60ecc1c30f9f2b488e05921cd0696b8a6672c22dc282a9ee6). The pool paid the account directly |

Aquarius's pools share one code through an entry that its owner can change, a new part of Stellar (CAP-85). Our adapter reads what runs right now, and stops the trade when it is not the code we reviewed. Run `node apps/cli/src/aquarius.ts --verify` to ask Stellar about both.

### Thirty real swaps, run again

We copied every swap at Soroswap that lost money in one week, 15 of them, and 15 fair ones, onto Stellar's test network, into pools holding the same amounts. A swap "lost" when it brought 0.5% and ten cents less than Stellar's own exchange was paying in those minutes.

| Real swaps | As they were | With Halley's minimum today | First run: Stellar's own price alone |
|---|---|---|---|
| 15 that lost money, $40.94 | Paid the same bad amount as in real life | 12 cancelled, $39.51 | 15 cancelled |
| 15 fair ones | Went through | 15 went through, and paid the same | 15 went through, and paid the same |

The first run was on 29 December in the morning. That afternoon we changed the rule to [the lower of two prices](#the-lower-of-two-prices), and in the evening we ran all thirty again. The three that now go through lost $0.76, $0.52 and $0.15: against today's price they were 0.3% to 0.4% short, inside the limit of 0.5%. Stopping them too would cost far more fair swaps, 41 in that week in place of 5. The price outside is Bitstamp's here, from the minutes before each swap; live, Halley asks several sources.

Fourteen of the 15 losses came from one account. `node apps/cli/src/thirty.ts --verify` asks Stellar about [all of them](../evidence/swaps/thirty.json), and about the reason for every cancelled one: Soroswap's own router said 507, too little would arrive. Stellar's servers forget a reason after about a week, so [we kept each one in their words](../evidence/swaps/refusals.json).

#### 407.58 and 407.92

The swap of 24 December has two fair minimums on our pages, and both are right. Each is the price on Stellar's own exchange, less 0.5%:

| Minimum | Where | Price of one euro |
|---|---|---|
| 407.58 | The story of that day: what the euros were worth when they were swapped, $409.63 | 1.0672558, the average from 21:35 to 21:40 UTC, the five minutes of the swap |
| 407.92 | The thirty swaps run again: what Halley could have known before it, $409.97 | 1.0681534, the average from 21:30 to 21:35 UTC, the five minutes before |

The swap brought 388.35, so either one stops it.

### From dollars to euros

None of those thirty went from dollars to euros, and that is the way a company with digital dollars pays people in euros. So on 30 December we took every such swap at Soroswap between 23 December, 14:34 UTC and 30 December, 13:45 UTC that went through one pool and says the least that its payer took: 11 of 15. The other four were fair. Three went through two pools, and one does not say its least in a way that we read. We kept [the list](../datasets/dollars-to-euros.json) before the first run.

| Real swaps | As they were | With Halley's minimum |
|---|---|---|
| 1 that lost money, $5.88 | [Paid 180.04 euros, as in real life](https://stellar.expert/explorer/testnet/tx/8d83641ede5030ec6b43882ba89ed7e2295b3609ee342bb91ec49688b796ea11) | [Cancelled. It asked for 184.06](https://stellar.expert/explorer/testnet/tx/f95714b6336212d62fbe416665fd24ba03351dbe8a670a5ca20e2ca22d03cfed) |
| 10 fair ones | Went through | 10 went through, and paid the same |

**Our price was there first.** Halley [wrote it on the test network](https://stellar.expert/explorer/testnet/tx/d8a9d4eb8a33ad67d6f61fbf5c87682cd4ee02aaec30a4ad8d0423f1a48ab712) at 06:30:02 UTC. [The swap](https://stellar.expert/explorer/public/tx/0efabdb6e1eb821b423578260d1c8c98a62195aafbe85d6dd4d01179de9c593f) was at 06:30:14, and it belongs to the account that also made 14 of the 15 losses above. For the ten fair ones the price outside is Bitstamp's, as in the table before. `node apps/cli/src/euros.ts --verify` asks Stellar about [every run](../evidence/swaps/dollars-to-euros.json), and whether our price was there in time.

### The add-on, on the exchanges' own sites
On 29 December we pressed Swap on [Soroswap's test site](https://testnet.soroswap.finance), with [our add-on](../apps/addon/README.md) and without. The pool there paid 26.84 lumens for 10 dollars that were worth about 91. A small stand-in wallet of ours signed for a test account.

| | Least asked for | Transaction |
|---|---|---|
| Without the add-on | 26.57 XLM for 10 USDC | [Paid 26.84 XLM](https://stellar.expert/explorer/testnet/tx/02229e50c805b57961f2e25a7567ec10b901fe779e84869aa01d1a16d98bf64b) |
| With it | 91.09 XLM for 10 USDC | [Cancelled](https://stellar.expert/explorer/testnet/tx/cabeaedb687a1554613de0e6f516374618c3a8681cda414238db2b52aac91aae) |
| With "Leave my next swap alone" | 2.66 XLM for 1 USDC | [Paid 2.68 XLM](https://stellar.expert/explorer/testnet/tx/a2c79e181483348840a0506de89b13eeb2602bfce6c99b82d1c0a6476212f344) |
| With it, for a swap that was fair already | 7.33 USDC for 20 XLM | [Paid 7.40 USDC](https://stellar.expert/explorer/testnet/tx/3be9356c96e2eb3eccebefc3b17ef94a32ce810b495b13e7525b0cdb79cfa3a6) |

On [Aquarius's test site](https://testnet.aqua.network), 20 lumens were worth about 2.05 euros. With the add-on the payment asked for 2.04 EURC and was [cancelled](https://stellar.expert/explorer/testnet/tx/ebf5e47760e820c5a3383e2c74ef74a3ab6ba3a12977ea12432fbe69134938e9). Left alone, it asked for 0.30 and [went through](https://stellar.expert/explorer/testnet/tx/2b7dd2c6324f810cb600d58962ed20fb66f1e83e51ab625c8c5b607791622296).

[All these signed payments](../evidence/swaps/addon.json). `pnpm test packages/mirror/test/addon-swaps.test.ts` works out each transaction number again from the payment itself. [GitHub also puts the add-on beside a real wallet](https://github.com/darkfallX/halley/actions/workflows/addon.yml), built from its own code, and reads what it signs.

### Our price is on Stellar before the swap

Every minute, Halley writes its price on the test network. About 20 minutes after a real swap, it is marked by the newest price that was there before it. A mark is never changed, and [every one counts](https://gethalley.up.railway.app/swaps#marks). `pnpm orbit marks --server https://gethalley.up.railway.app` asks Stellar's own two servers whether our price was there in time, whether it says what we claim, and whether the swap paid that much.

[The marks as they stood on 1 January, 10:43 UTC](../evidence/swaps/2027-01-01-marks.json), just as our server answered: 795 swaps by today's rule. It would have stopped 8 of the 9 losses, and refused 6 of the 786 fair ones. The live count goes on from there. Before that rule, 109 swaps were marked by the price outside alone. They are counted apart, in the same file.

#### Six losses from dollars to euros

On 30 and 31 December, six real swaps from dollars to euros at Soroswap lost money after our price was already there. All times are UTC.

| Day | Our price, on the test network | The swap, on the real network | Paid | Halley's minimum | They got | Lost |
|---|---|---|---|---|---|---|
| 30 December | [06:30:02](https://stellar.expert/explorer/testnet/tx/d8a9d4eb8a33ad67d6f61fbf5c87682cd4ee02aaec30a4ad8d0423f1a48ab712) | [06:30:14](https://stellar.expert/explorer/public/tx/0efabdb6e1eb821b423578260d1c8c98a62195aafbe85d6dd4d01179de9c593f) | 196.64 dollars | 184.06 euros | 180.04 euros | $5.88 |
| 30 December | [21:30:02](https://stellar.expert/explorer/testnet/tx/e34316eed2a7c6d556913f9664684e3cd52ef0c33c5d98d69c7985961dd15988) | [21:30:53](https://stellar.expert/explorer/public/tx/b5f16a6e422aa3d19a9bf6fc83bb56e0c02bb35ae9e762578873055c7f221d23) | 88.47 dollars | 83.09 euros | 82.41 euros | $1.35 |
| 31 December | [03:31:02](https://stellar.expert/explorer/testnet/tx/5f33df1f5f1523ef86c6349fa35ceb465e5be58cacb23e15a81ead9510193db5) | [03:31:27](https://stellar.expert/explorer/public/tx/af0c7168f541ae4676eaa4ac5383c65cd78d54f3f54f820a47d27fe489859a03) | 117.95 dollars | 110.73 euros | 109.74 euros | $1.76 |
| 31 December | [10:24:02](https://stellar.expert/explorer/testnet/tx/f5c2f350c452e1b15a6995504b3be9a992d63a438854941ff584182bef6fe01a) | [10:24:45](https://stellar.expert/explorer/public/tx/b4345aeea7466c053e32339f176f4eeb6cdee9c98cae68e33384ba7c5bcfe0b3) | 121.86 dollars | 114.38 euros | 113.11 euros | $2.33 |
| 31 December | [10:41:02](https://stellar.expert/explorer/testnet/tx/4470ddbe19d125569afff26f3dcd25a683bb4dbd974cd3815ca2650e587908b3) | [10:41:20](https://stellar.expert/explorer/public/tx/1f04ec696989000ef2dd7cdd2ac39e94611dff7a90e6a174fe82183a89801974) | 87.47 dollars | 82.10 euros | 81.42 euros | $1.40 |
| 31 December | [10:50:02](https://stellar.expert/explorer/testnet/tx/65ed070e7e11400ebd1326a50c2cb686ad88146112ecf0b1d0bfa93a23b383d2) | [10:50:35](https://stellar.expert/explorer/public/tx/aa3aac1a1d2f149813f5d54b0a96c41868fecc333409e6b04a49351cd0787710) | 130.71 dollars | 122.72 euros | 120.87 euros | $2.99 |

Together that is $15.71. By our price, Halley's minimum would have stopped each of them. All six are from the account of 24 December, and it is not ours.

#### After a no

Was there a fair price for those six amounts after all? For each we took the first payment after it that went straight from dollars to euros on Stellar's own exchange and was at least as large, whatever it got. Then we worked out what the same amount brings at its average price.

| The swap (UTC) | Paid | They got | Halley's minimum | The next payment of that size | The same amount there |
|---|---|---|---|---|---|
| [30 December, 06:30](https://stellar.expert/explorer/public/tx/0efabdb6e1eb821b423578260d1c8c98a62195aafbe85d6dd4d01179de9c593f) | 196.64 dollars | 180.04 euros | 184.06 euros | [63 minutes later](https://stellar.expert/explorer/public/tx/7961f753cadf1e3d5fe5526acfca54c27723c136909cbe16dc55bfd2f2714212), 397.86 dollars | **185.53 euros** |
| [30 December, 21:30](https://stellar.expert/explorer/public/tx/b5f16a6e422aa3d19a9bf6fc83bb56e0c02bb35ae9e762578873055c7f221d23) | 88.47 dollars | 82.41 euros | 83.09 euros | [39 minutes later](https://stellar.expert/explorer/public/tx/148d2e3e473eecbbb813dd814d58ad9a7be4f6b335987b3f5fe467b16ef50bc1), 257.33 dollars | **83.67 euros** |
| [31 December, 03:31](https://stellar.expert/explorer/public/tx/af0c7168f541ae4676eaa4ac5383c65cd78d54f3f54f820a47d27fe489859a03) | 117.95 dollars | 109.74 euros | 110.73 euros | [4 hours later](https://stellar.expert/explorer/public/tx/0a084b93905c154ac0fbacc17e3986fb65f0598868730bf05288f894abda2ae5), 870.00 dollars | **111.60 euros** |
| [31 December, 10:24](https://stellar.expert/explorer/public/tx/b4345aeea7466c053e32339f176f4eeb6cdee9c98cae68e33384ba7c5bcfe0b3) | 121.86 dollars | 113.11 euros | 114.38 euros | [14 minutes later](https://stellar.expert/explorer/public/tx/d4e4d51832d8f30f5bffc94838b8006a326c5b01f9f093eccf55ceb3baeac4c3), 288.45 dollars | **115.27 euros** |
| [31 December, 10:41](https://stellar.expert/explorer/public/tx/1f04ec696989000ef2dd7cdd2ac39e94611dff7a90e6a174fe82183a89801974) | 87.47 dollars | 81.42 euros | 82.10 euros | [20 minutes later](https://stellar.expert/explorer/public/tx/454db27a3f28e3144631e0e92f0b564063eba71e8a0d431a0fa42e1b9083795c), 10,000.00 dollars | **82.62 euros** |
| [31 December, 10:50](https://stellar.expert/explorer/public/tx/aa3aac1a1d2f149813f5d54b0a96c41868fecc333409e6b04a49351cd0787710) | 130.71 dollars | 120.87 euros | 122.72 euros | [10 minutes later](https://stellar.expert/explorer/public/tx/454db27a3f28e3144631e0e92f0b564063eba71e8a0d431a0fa42e1b9083795c), 10,000.00 dollars | **123.46 euros** |

Each time, that price was better than Halley's minimum. At those prices the six payments would have brought **14.57 euros more** together. The wait is the time until somebody else sent that much. A fair offer may have stood there sooner.

Fees change little. A cancelled swap costs at most the fee that they paid anyway, 0.10 to 1.60 XLM, and the payments in the table cost 0.00001 or 0.00002 XLM. These are other people's payments, so this is what the exchange paid and not a payment of ours. `node apps/cli/src/after.ts` asks Stellar about [each one](../evidence/swaps/after-a-no.json).

### The lower of two prices

A coin can be a little cheaper on Stellar than outside. Then no swap there can reach the price outside, and a strict minimum turns fair ones away. So Halley takes the lower of the price outside and what Stellar's own exchange paid in the last five minutes that are over. Somebody could push that second price down on purpose, so it may take off 1% at most.

We wrote the rule down first, and then counted on real swaps that other people made, with a limit of 0.5%:

| Which price | The week of 22 to 29 December: 1,777 swaps, 15 lost | Older, back to September: 7,514 swaps, 105 lost |
|---|---|---|
| Outside alone | 12 losses caught, 36 fair ones refused | 58 caught, 644 refused |
| Stellar's own exchange alone | 15 caught, 41 refused | 105 caught, 1,356 refused |
| **The lower of the two** | **12 caught, 5 refused** | **58 caught, 364 refused** |

Those 12 were $39.51 of the $40.94 that was lost that week. The older swaps are those of accounts that also traded in that week. A swap "lost" when it brought 0.5% and ten cents less than on Stellar's own exchange, so catching them with that exchange's own price is almost true by definition. For these counts the price outside is Bitstamp's, from the minutes before each swap. `node apps/cli/src/two-prices.ts` counts them again from [the saved swaps](../evidence/swaps/two-prices.json).

### Who lost, and where

Those 120 losses came from ten accounts. **For seven of the ten, Halley would have stopped at least one loss.** This is what the lower of the two prices does with them, by the place where the payer sent the swap:

| Where | Accounts | Losses | Cancelled | Money kept |
|---|---|---|---|---|
| Soroswap | 2 | 61 | 47 | $291.15 of $340.40 |
| Another exchange or app's contract | 5 | 26 | 23 | $17.30 of $20.43 |
| Aquarius | 2 | 4 | 0 | $0 of $18.70 |
| Stellar's own exchange | 3 | 29 | 0 | $0 of $132.53 |
| **All** | **10** | **120** | **70** | **$308.46 of $512.05** |

One account can stand in two rows. The 29 on Stellar's own exchange all got within 0.5% of the price outside: that exchange was just paying more than the rest of the world, and they missed the extra. One account made 60 of the 61 losses at Soroswap, and 94% of the money kept is that account's. The other nine lost 31 times outside Stellar's own exchange, and Halley cancels 24 of those. [Each loss, with a number in place of the account](../evidence/swaps/who-lost.json).

### The Pool C test on Stellar

[Recorded on 27 December 2026](../evidence/exam/pool-c.json). The quote for 100 ODEUR was a simulation of 99.4029833 ODUSD. Both orders specified a minimum of **98.9059684 ODUSD**. The amounts here are lab tokens on testnet.

| Ledger | What happened | Transaction |
|---|---|---|
| 6,465,219 | We set Pool C to pay 25% less. | [Change](https://stellar.expert/explorer/testnet/tx/b353467e9502d8946448dd31793c732561020f5cf95a3aa0e8bf61f5e18079dc) |
| 6,465,220 | The test dollar stopped at Pool C. | [Lap](https://stellar.expert/explorer/testnet/tx/9bf751ed2d11d7163c4138e4becba8a59951fb5e0ad25248f2c9908816aeb728) |
| 6,465,221 | The guarded swap failed and the payer kept the input tokens. | [Guard](https://stellar.expert/explorer/testnet/tx/46e873a31b64db8499e79765f26375b45d12ef69b795f89879151647f4ffffe6) |
| 6,465,222 | Halley recorded the fingerprint of the answer naming Pool C and 25%. | [Answer](https://stellar.expert/explorer/testnet/tx/59d624c109b5ed18d739880907c2c528d46153b0655355f663d6f38e2a5ab675) |
| 6,465,222 | The direct swap succeeded and paid 74.5507613 ODUSD. | [Transfers](https://horizon-testnet.stellar.org/transactions/e8c0ba1b711b029793e1ab463e644ed81642b9f87f2fe9a2fe65e9ae5f11252b/operations) |
| 6,465,223 | The treasury declined the next trade. | [Treasury](https://stellar.expert/explorer/testnet/tx/7462e7a37ad687cf32a7172574f67418aaeaf00610e746e23c9ecb83a3301f4a) |

Two entries share a ledger. Stellar’s transaction order puts the answer first. Run `node exam.mjs --recheck evidence/exam/pool-c.json` to check that order, the two minimums and the direct transfers. The [saved Horizon extracts](../packages/blind/test/pool-c-horizon.json) also let the regression test run offline.

### One long trip, over the bridge and back
27 December, 02:04 UTC. The hourly trip crossed to another network and came home in 38 seconds. Nobody pressed a button.

| What happened | Look it up |
|---|---|
| A dollar sets out | [out](https://stellar.expert/explorer/testnet/tx/b9e458797de9f2396614d3dcf03862bb2c33353ac842939da85217603ade65b7) |
| The bridge may take exactly this dollar, and no more | [allowed](https://stellar.expert/explorer/testnet/tx/fe270ae8baeefc041a9666f1070c1585e72fb26571959ef12d91d84c47a55570) |
| It leaves Stellar | [left](https://stellar.expert/explorer/testnet/tx/ca690ef59167ebffdc89f8cb5dc0c192ac891a15e787ac278331a94296934070) |
| Circle delivers it to Arc, another network | [on Arc](https://testnet.arcscan.app/tx/0x5807911968a5c645e89a98c0178d4398d5698c87ff04c716d4608af5bc55d8b7) |
| It leaves Arc again | [left Arc](https://testnet.arcscan.app/tx/0x0005c126f1b234aef2e6cd634f7ea46be23104cb563c54bb4852d84edc79da4c) |
| We try to change the name on the way, and to deliver it a second time | Circle's contracts say no to both |
| It is back on Stellar: 0.88 of the dollar. 0.07 paid Circle's delivery, 0.05 stayed on Arc for fees | [home](https://stellar.expert/explorer/testnet/tx/872a65709e2f5bae62ee45c46b0e49e95a9efdea0a2d732fa93d0318c215fe18) |
| It goes back to the account it came from | [given back](https://stellar.expert/explorer/testnet/tx/35c63a3457857261b4a795c5b5b0ed6a2dd38fdc2723bcd61f4508a8c7bfb812) |

### More transactions worth opening
A refusal before a swap can appear as a successful call that moved nothing. When the guard stops a swap after checking balances, Stellar records a failed transaction.

| What happened | On Stellar |
|---|---|
| Our first dollar went out, and came home | [out](https://stellar.expert/explorer/testnet/tx/f29dcad7c794244e1ffea22a44c25a9b6fdb1e32fdf25a4da4fe5ae85dafcc14), [home](https://stellar.expert/explorer/testnet/tx/769d7515241e900ff23cd6fdc2888ed5e7ba82591ee16eb6fb7c50c1906a1363) |
| 10,000 on the same route was refused: it would lose too much | [refused](https://stellar.expert/explorer/testnet/tx/e1e49f012b2e362a4999aa82e60b6b12f87359e1460976f801214d579a0092b5) |
| A pool promised 99.60 and paid 89.64. The guard had the same trade undone | [without](https://stellar.expert/explorer/testnet/tx/fd1acbb77bdf679e764b6152b8be811cab364da37dc89f45641db82543f34f5d), [with the guard](https://stellar.expert/explorer/testnet/tx/1814668aac38245d86ec1b6116b982344f70d0c8a2a6c04b97a4a9af56d7b8cb) |
| The February market, built again: 1 dollar came back as 0.0093. The guard refused it | [without](https://stellar.expert/explorer/testnet/tx/ecc2f6af4e2d464c28a113c44c3ba8a4b9f5cb8cf3ff6dc0c3594776e3363770), [with the guard](https://stellar.expert/explorer/testnet/tx/1dc9ef262f03917eca78ed1c07001f7892528b0079cb1cc43b5021caf54ecfa5) |
| A receipt was stamped with a quantum-safe signature | [stamped](https://stellar.expert/explorer/testnet/tx/cbc3219a5220d18d3e33eb0c8c422f04a0c3be7de053a6d6d8a8ff7405166674) |
| The exam's own secret break, and Halley's dollar refused right after | [the break](https://stellar.expert/explorer/testnet/tx/f3c37554e296367accf839f618be17f44595e3f43550acff5bac945e4ba176b4), [refused](https://stellar.expert/explorer/testnet/tx/8e13bc6b418777efee72cb4391df24143e54e9ff83bd697bbf0325757e3480a5) |

## How we test it

- [The check report](checks.md) names the commit, the test results and which claims they cover. [GitHub checks](../.github/workflows/checks.yml) run on pushes.
- We changed one thing at a time in a copy of the code. [The tests caught 1,588 of 1,590 changes](planted-mistakes.md).
- [Timed visits](visits.json) follow test dollars from a fresh browser to their receipts. These are automated runs.
- [The public server reports its version](https://gethalley.up.railway.app/v1/version). You can compare it to the checkout you’re running.
