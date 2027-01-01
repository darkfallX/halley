# What was checked

Made by `pnpm check` on 2027-01-01 11:43 UTC, at commit `d720570`. Run it yourself: it needs no server, key or account.

| Check | Result | |
|---|---|---|
| Types | passed | No errors in strict mode |
| Tests | passed | 938 of 938. 1 more only on another kind of computer: lock.test.ts is not fooled when a new container gives the old number to something else |
| Contract tests | passed | 98 passed |
| Keys and passwords in the history | passed | Nothing found in 117,829 added lines. |
| Known flaws in the libraries | passed | No known vulnerabilities found |
| Every receipt in this copy, against public records (a few minutes) | passed | 36 of 36 check out |
| Original and public contract addresses on Stellar testnet | passed | 24 deployed contracts matched |
| Our answers about secret breaks, against Stellar alone | passed | every-break: 13 right, 0 wrong, 0 not finished. pool-c: 1 right, 0 wrong, 0 not finished. |

| What must be true | Result |
|---|---|
| The real loss of 24 December has the numbers from Stellar, and the run with test money paid the same to the last digit | passed, 3 tests |
| Anybody can see what an account's own swaps lost, a loan is never taken for one, and a missing answer is never good news | passed, 6 tests |
| A fair price is the lower of two, and in 9,291 real swaps that catches the same losses and refuses far fewer fair ones | passed, 5 tests |
| Our price is on Stellar before the swaps it is marked by, every mark is shown, and none is ever changed | passed, 5 tests |
| A payment gets a fair least before it is signed, nothing else in it changes, and what we cannot read stays as it was | passed, 5 tests |
| Of thirty real swaps run again by today's rule, Stellar cancelled twelve of the fifteen that lost, $39.51 of $40.94, and paid the fifteen that were fair | passed, 6 tests |
| Of eleven real swaps from dollars to euros run again, Stellar cancelled the one that lost and paid the ten that were fair, and our price was there before that loss | passed, 4 tests |
| Six amounts that our price said no to would all have brought a fair price soon after, 14.57 euros more together | passed, 2 tests |
| The browser add-on raises the least of a swap on its way to the wallet, leaves everything else alone, and tells nobody | passed, 7 tests |
| An honest swap is never called a loss, and a week is vouched for only once every price was read | passed, 5 tests |
| A saved exam pauses during an outage and keeps the unfinished round | passed, 1 test |
| A payout comparison includes only quotes we received | passed, 2 tests |
| The verifier checks all the public contracts that our guides list | passed, 1 test |
| A saved test shows the direct payment and the guard with the same minimum | passed, 2 tests |
| An incomplete comparison never turns into a claim about every route | passed, 1 test |
| A new copy makes its own test pools, can be stopped half way, and starts from an empty database | passed, 4 tests |
| If Stellar wipes its test network, a copy notices, keeps the old records and starts again | passed, 2 tests |
| Amounts are exact to the last digit, and rounding is always against us | passed, 5 tests |
| No trade can take value out of a pool, whatever the numbers | passed, 4 tests |
| The largest safe amount is the real edge: it passes, and one unit more does not | passed, 3 tests |
| A trip takes every stop in order, and never repeats a trade in the same direction | passed, 3 tests |
| A dollar goes out, comes home, and the trade that is too large is refused for being too large | passed, 4 tests |
| After a crash nothing is paid twice, and nothing is forgotten | passed, 6 tests |
| A dollar that is still away when its lap ends or our server stops is brought home, and we say that it came late | passed, 9 tests |
| Anyone can count our dollars from Stellar alone, and a missing one is never left out | passed, 4 tests |
| A server that hangs ends itself, so that it can be started again | passed, 4 tests |
| A lap never says that the dollar came home when a single unit is missing, and a stop names the place that broke | passed, 3 tests |
| The receipt of a trip gets a quantum-safe signature, a contract on Stellar checks it, and it is stamped once | passed, 7 tests |
| If one single unit goes missing, no other dollar leaves until a person has looked | passed, 2 tests |
| The guard refuses a bad price, an old price, changed terms, changed code and a used order | passed, 6 tests |
| If an exchange promises a fair price and pays less, the whole trade is undone | passed, 1 test |
| The February and August incidents play back from the original ledgers, always the same, and without knowing the future | passed, 6 tests |
| The December replay says what six pools held and how much time was left, and does not claim that our own question would have saved any of them | passed, 9 tests |
| The Failure Lab breaks only what it made, and never passes by accident | passed, 5 tests |
| When we lose sight of the real network, we say so, and never call it healthy or broken | passed, 10 tests |
| Before a payment, only a fresh "go" is a yes | passed, 11 tests |
| Many questions at once do not make our watch late | passed, 2 tests |
| Whoever hears our alerts can tell that they are ours | passed, 3 tests |
| An incident on the real network keeps where, why and the look that shows it, also after it is over | passed, 5 tests |
| On the real network, only a real "no" counts as one, and a way that is too small for an amount is a limit, not an incident | passed, 10 tests |
| We notice when Stellar itself stops, and when USDC is not worth a dollar any more | passed, 3 tests |
| Nothing here can send to the real network, or sign for it | passed, 4 tests |
| Real money ships switched off, and one switch does not turn it on | passed, 5 tests |
| A real-money lap that is switched off, over a limit, out of date, not approved or changed never flies | passed, 35 tests |
| Lost, edited or shared books cannot hide a loss or free a used approval | passed, 6 tests |
| Our Soroswap adapter pays what Soroswap says, and never keeps coins | passed, 3 tests |
| Our Aquarius adapter asks the pool, never keeps coins, and stops when the code all its pools share is changed | passed, 6 tests |
| On Stellar's own exchange the least comes from what the money is worth outside, and a nonsense offer is refused | passed, 3 tests |
| A dollar that left for another network is delivered once, and never sent again | passed, 5 tests |
| A program that pays is charged once, however often it asks | passed, 4 tests |
| A buyer signs again only when its last approval can never be used, also when the payment service accepts one and never sends it | passed, 7 tests |
| An agent can spend within its limits and no further, and can be dismissed | passed, 4 tests |
| Private amounts and keys cannot be written down, not even in an error | passed, 3 tests |
| Another contract can refuse to trade while the dollar has not come home, and one reporter alone cannot mislead it | passed, 5 tests |
| No long random run of trades makes a coin appear, breaks a limit or lets a refusal change anything | passed, 1 test |
| A server of any other network is refused before it is asked anything else | passed, 1 test |
| A receipt that was changed, or signed by somebody else, is found out | passed, 7 tests |
| Why a trade was refused can still be checked when no server remembers it: Stellar keeps a fingerprint of the answer | passed, 10 tests |
| The live page goes on after a lost connection, without gaps or repeats | passed, 2 tests |
| Strangers cannot use up the server, act for others, or reach our files | passed, 6 tests |
| Alerts are signed, never go to a private address, and stop when nobody listens | passed, 4 tests |
| The database is copied while it runs, and can be put back without forgetting money on its way | passed, 4 tests |
| A small disk does not fill up: old details go and old receipts are packed, and every answer stays the same | passed, 7 tests |
| From your own amount to an approved trade: only what you approved, and only once | passed, 4 tests |
| A server that goes silent, blank or too busy for a while, or loses a payment we gave it, does not cost a lap, and is never blamed on the route | passed, 15 tests |
| A refusal is put down to the contract that gave it, in its own words. One that only means we were too late is our fault | passed, 11 tests |
| When our own prices got too old, we set new ones and ask again, and only while nothing was sent | passed, 5 tests |
| A trip is as patient with other people's servers, and calls our own silence our fault | passed, 8 tests |
| A reply that breaks off half way is a lost one, never an empty one | passed, 2 tests |
| When public servers do not answer, a receipt is "cannot tell", never "false" | passed, 2 tests |
| A contract built from this source can be matched to the live one on any system, and one changed byte is found | passed, 2 tests |
| Halley needs no settings, and will not start on one that is wrong or unsafe | passed, 2 tests |
| A Full Orbit is one dollar all the way, and says where it stopped | passed, 4 tests |
| Full Orbits also leave by themselves, one in each slot, and take none away from visitors | passed, 4 tests |
| The report of how it has been running hides nothing: what was due, what got home, and why the rest did not | passed, 5 tests |
| Whoever takes a private copy of the route is the only one who can change it, and nobody gets a used copy | passed, 4 tests |
| Halley answers about a secret break on Stellar before it reads what was done, and a miss counts as a miss | passed, 7 tests |
| The standalone exam and the server grade the same answers alike | passed, 3 tests |
| Any website may read from Halley and ask how much can go. None can start anything | passed, 1 test |
| A link leads anyone to its page, and shows the right address and picture when it is shared | passed, 2 tests |
