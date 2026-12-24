# What was checked

Made by `pnpm check` on 2026-12-24 21:16 UTC, at commit `56eb2d3`. Run it yourself: it needs no server, key or account.

| Check | Result | |
|---|---|---|
| Types | passed | No errors in strict mode |
| Tests | passed | 324 of 324 |
| Contract tests | passed | 35 passed |
| Keys and passwords in the history | passed | Nothing found in 51,993 added lines. |
| Known flaws in the libraries | passed | No known vulnerabilities found |
| Every receipt in this copy, against public records (a few minutes) | passed | 33 of 33 check out |

| What must be true | Result |
|---|---|
| A new copy makes its own test pools, can be stopped half way, and starts from an empty database | passed, 4 tests |
| If Stellar wipes its test network, a copy notices, keeps the old records and starts again | passed, 2 tests |
| Amounts are exact to the last digit, and rounding is always against us | passed, 5 tests |
| No trade can take value out of a pool, whatever the numbers | passed, 4 tests |
| The largest safe amount is the real edge: it passes, and one unit more does not | passed, 3 tests |
| A trip takes every stop in order, and never repeats a trade in the same direction | passed, 3 tests |
| A dollar goes out, comes home, and the trade that is too large is refused | passed, 3 tests |
| After a crash nothing is paid twice, and nothing is forgotten | passed, 6 tests |
| If one single unit goes missing, no other dollar leaves until a person has looked | passed, 2 tests |
| The guard refuses a bad price, an old price, changed terms, changed code and a used order | passed, 6 tests |
| If an exchange promises a fair price and pays less, the whole trade is undone | passed, 1 test |
| The February and August incidents play back from the original ledgers, always the same, and without knowing the future | passed, 6 tests |
| The Failure Lab breaks only what it made, and never passes by accident | passed, 4 tests |
| When we lose sight of the real network, we say so, and never call it healthy or broken | passed, 5 tests |
| Nothing here can send to the real network, or sign for it | passed, 4 tests |
| Real money ships switched off, and one switch does not turn it on | passed, 5 tests |
| A real-money lap that is switched off, over a limit, out of date, not approved or changed never flies | passed, 35 tests |
| Lost, edited or shared books cannot hide a loss or free a used approval | passed, 6 tests |
| Our Soroswap adapter pays what Soroswap says, and never keeps coins | passed, 3 tests |
| A dollar that left for another network is delivered once, and never sent again | passed, 5 tests |
| A program that pays is charged once, however often it asks | passed, 4 tests |
| An agent can spend within its limits and no further, and can be dismissed | passed, 4 tests |
| Private amounts and keys cannot be written down, not even in an error | passed, 3 tests |
| Another contract can refuse to trade while the dollar has not come home, and one reporter alone cannot mislead it | passed, 5 tests |
| A receipt that was changed, or signed by somebody else, is found out | passed, 5 tests |
| The live page goes on after a lost connection, without gaps or repeats | passed, 2 tests |
| Strangers cannot use up the server, act for others, or reach our files | passed, 6 tests |
| Alerts are signed, never go to a private address, and stop when nobody listens | passed, 4 tests |
| The database is copied while it runs, and can be put back without forgetting money on its way | passed, 3 tests |
| From your own amount to an approved trade: only what you approved, and only once | passed, 4 tests |
| A server that goes silent, blank or too busy for a while does not cost a lap, and is never blamed on the route | passed, 7 tests |
| When public servers do not answer, a receipt is "cannot tell", never "false" | passed, 2 tests |
| A contract built from this source can be matched to the live one on any system, and one changed byte is found | passed, 2 tests |
| Halley needs no settings, and will not start on one that is wrong or unsafe | passed, 2 tests |
| A Full Orbit is one dollar all the way, and says where it stopped | passed, 4 tests |
