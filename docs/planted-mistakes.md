# Planted mistakes

Do our tests notice when the code is wrong? `pnpm check:mistakes` plants one small mistake at a time in a throw-away copy of our
own code, for example `<` instead of `<=`, or one line left out. Then it runs the tests that come past that line.
This page was written by that command on 2026-12-26, from commit 6698e63.

**1624 mistakes planted. 46 of them cannot matter. Of the other 1578, our tests noticed 1576.**

| Part | Planted | Caught | Never ended | Missed | Cannot matter | No test comes there | Not certain | Rust refused |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| canary | 614 | 608 | 2 | 1 | 3 | 0 | 0 | 0 |
| contracts | 573 | 564 | 0 | 1 | 8 | 0 | 0 | 37 |
| domain | 117 | 111 | 0 | 0 | 6 | 0 | 0 | 0 |
| market | 297 | 266 | 2 | 0 | 29 | 0 | 0 | 0 |
| evidence | 23 | 23 | 0 | 0 | 0 | 0 | 0 | 0 |
| **All** | 1624 | 1572 | 4 | 2 | 46 | 0 | 0 | 37 |

- **Never ended**: the mistake made the code run on for ever. A time limit noticed it.
- **Cannot matter**: no test noticed it, and none could. We looked at each one, and our reasons are below.
- **Rust refused**: this mistake does not compile, for example two arguments of different types swapped. It is not counted as planted.
- **Not covered at all**: packages/alerts, packages/blind, packages/db, packages/full-orbit, packages/history, packages/journeys, packages/keys, packages/lab, packages/metered, packages/mirror, packages/private, packages/routes, packages/sdk, packages/setup, packages/stellar, apps.
- Many of our tests were written after this command had shown us what was missing. So this is not how good they were before.

## Missed

No test notices these.

| Where | What was changed | The line it is in |
| --- | --- | --- |
| contracts/orbit-registry/src/lib.rs:76 | `env.storage().temporary().extend_ttl(&key, 0, o.expires_ledger - now);  →  nothing` | `env.storage().temporary().extend_ttl(&key, 0, o.expires_ledger - now);` A known weakness of the contract that is live, not a harmless place. This line never makes a new vote live longer. The test network keeps one for 720 ledgers, and our reports may live for up to 17,280. After that the first reporter has to sign once more. |
| packages/canary/src/books.ts:155 | `true  →  false` | `` appendFileSync(this.file, `${JSON.stringify(line)}\n`, { flush: true }) `` Only a power cut would show it, and a test cannot cause one. |

## Cannot matter

No test noticed these either, for the reason given.

| Where | What was changed | Why it cannot matter |
| --- | --- | --- |
| contracts/orbit-guard/src/lib.rs:178 | `i.amount_in, price  →  price, i.amount_in` | It is a multiplication, so the order of these two makes no difference. |
| contracts/orbit-policy/src/lib.rs:95 | `Reason::UnknownRoute  →  Reason::Overflow` | The number of the newest rules and the rules themselves are always saved together, so the line before has already said no. |
| contracts/orbit-policy/src/lib.rs:123 | `Reason::UnknownRoute  →  Reason::Overflow` | The rules were read a few lines earlier, so the route is known here. |
| contracts/orbit-types/src/math.rs:39 | `amount_in, price  →  price, amount_in` | It is a multiplication, so the order of these two makes no difference. |
| contracts/orbit-types/src/math.rs:40 | `reference, keep  →  keep, reference` | It is a multiplication, so the order of these two makes no difference. |
| contracts/orbit-types/src/math.rs:51 | `v > p.price  →  >=` | Two equal prices can stand in either order. |
| contracts/soroswap-venue/src/lib.rs:116 | `amount_in, 3  →  3, amount_in` | It is a multiplication, so the order of these two makes no difference. |
| contracts/soroswap-venue/src/lib.rs:117 | `after_fee, reserve_out  →  reserve_out, after_fee` | It is a multiplication, so the order of these two makes no difference. |
| packages/canary/src/account.ts:34 | `xlm > 0n  →  >=` | With exactly nothing left over, both sides give zero. |
| packages/canary/src/books.ts:58 | `lap.returned! < amount  →  <=` | When exactly the whole amount came home, both sides give zero. |
| packages/canary/src/gate.ts:184 | `x > y  →  >=` | When both numbers are the same, it makes no difference which one is kept. |
| packages/domain/src/amount.ts:24 | `atoms < 0n  →  <=` | Zero with a minus sign in front of it is still zero. |
| packages/domain/src/amount.ts:24 | `0n  →  (0n + 1n)` | Zero with a minus sign in front of it is still zero. |
| packages/domain/src/amount.ts:54 | `mulDivFloor(returned, BPS, deployed)  →  the first two swapped` | It is a multiplication, so the order of these two makes no difference. |
| packages/domain/src/canonical.ts:12 | `a < b  →  <=` | No two fields have the same name, and sorting only looks at whether the answer is above or below zero. |
| packages/domain/src/canonical.ts:12 | `1  →  (1 + 1)` | No two fields have the same name, and sorting only looks at whether the answer is above or below zero. |
| packages/domain/src/canonical.ts:12 | `1  →  (1 + 1)` | No two fields have the same name, and sorting only looks at whether the answer is above or below zero. |
| packages/market/src/capacity.ts:36 | `fail > pass  →  >=` | A passing and a failing amount are never the same amount. |
| packages/market/src/capacity.ts:53 | `mulDivFloor(base[0], p.amount, base[1])  →  the first two swapped` | It is a multiplication, so the order of these two makes no difference. |
| packages/market/src/capacity.ts:53 | `1n  →  (1n + 1n)` | The smallest amount always brought back something, so a larger one's fair share is never nothing. |
| packages/market/src/capacity.ts:114 | `1n  →  (1n + 1n)` | It only has to be below every real amount, and it still is. |
| packages/market/src/capacity.ts:115 | `10n  →  (10n + 1n)` | It only turns the order around, so that the smallest amount comes first. Any number this large does that. |
| packages/market/src/capacity.ts:115 | `30n  →  (30n + 1n)` | It only turns the order around, so that the smallest amount comes first. Any number this large does that. |
| packages/market/src/capacity.ts:115 | `1n  →  (1n + 1n)` | It only has to be below every real amount, and it still is. |
| packages/market/src/capacity.ts:116 | `1  →  (1 + 1)` | It only has to be below every real amount, and it still is. |
| packages/market/src/capacity.ts:118 | `1  →  (1 + 1)` | Sorting only looks at whether the answer is below zero. |
| packages/market/src/capacity.ts:118 | `score(a) < score(b)  →  !(score(a) < score(b))` | Sorting only looks at whether the answer is below zero. |
| packages/market/src/capacity.ts:118 | `score(a) < score(b)  →  <=` | Sorting only looks at whether the answer is below zero. |
| packages/market/src/capacity.ts:118 | `1  →  (1 + 1)` | Sorting only looks at whether the answer is below zero. |
| packages/market/src/capacity.ts:118 | `0  →  (0 + 1)` | Sorting only looks at whether the answer is below zero. |
| packages/market/src/lab.ts:32 | `mulDivCeil(amount, s.price, UNIT)  →  the first two swapped` | It is a multiplication, so the order of these two makes no difference. |
| packages/market/src/lab.ts:32 | `mulDivCeil(amount, UNIT, s.price)  →  the first two swapped` | It is a multiplication, so the order of these two makes no difference. |
| packages/market/src/search.ts:38 | `a.amount < b.amount  →  <=` | No amount is in the list twice, and sorting only looks at whether the answer is above or below zero. |
| packages/market/src/search.ts:38 | `1  →  (1 + 1)` | No amount is in the list twice, and sorting only looks at whether the answer is above or below zero. |
| packages/market/src/search.ts:38 | `1  →  (1 + 1)` | No amount is in the list twice, and sorting only looks at whether the answer is above or below zero. |
| packages/market/src/search.ts:47 | `high.amount - low.amount <= 1n  →  <` | Between two neighbouring amounts there is nothing to try, and the next line drops the two themselves. |
| packages/market/src/search.ts:47 | `high.amount - low.amount  →  +` | Between two neighbouring amounts there is nothing to try, and the next line drops the two themselves. |
| packages/market/src/search.ts:51 | `a > low.amount && a < high.amount  →  \|\|` | These would only let in amounts that were already asked, and those are dropped before asking. |
| packages/market/src/search.ts:51 | `a > low.amount  →  >=` | These would only let in amounts that were already asked, and those are dropped before asking. |
| packages/market/src/search.ts:51 | `a < high.amount  →  <=` | These would only let in amounts that were already asked, and those are dropped before asking. |
| packages/market/src/search.ts:68 | `p.amount > largestPassing  →  >=` | The amount itself passed, and this list is only searched for amounts that failed or are unknown. |
| packages/market/src/trip.ts:63 | `lossBps > 0  →  >=` | Exactly nothing lost is never over the limit, so this line is not reached with zero. |
| packages/market/src/trip.ts:111 | `lossBps > 0  →  >=` | Exactly nothing lost is never over the limit, so this line is not reached with zero. |
| packages/market/src/trip.ts:118 | `missing > 0n  →  >=` | With nothing missing, both sides give zero. |
| packages/market/src/trip.ts:118 | `mulDivCeil(missing, BPS, fair)  →  the first two swapped` | It is a multiplication, so the order of these two makes no difference. |
| packages/market/src/trip.ts:121 | `bps > 0  →  >=` | These words are only used for a trade over the limit, and zero never is. |
