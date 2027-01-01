# What changed

## 1.9.4, 1 January 2027
- **The add-on never lets a swap through unprotected without asking (1.6.4).** When there is no fresh price, the swap waits before it reaches your wallet, and you choose: Cancel, or Continue without Halley. Before, it went on with a notice.
- The check of our replayed swaps also confirms who cancelled each one and why: Soroswap's router, because too little would arrive. We kept its words, because Stellar's servers forget them after about a week.
- The proof page explains why the swap of 24 December has the minimum 407.58 in one place and 407.92 in another.
- The add-on's picture shows what Stellar recorded, beside what the exchange said.

## 1.9.3, 31 December 2026
- The list of swaps next to our price uses the same rule for "lost" as every other page: at least 0.5% and ten cents.

## 1.9.2, 31 December 2026
- Receipts with a trip to Arc check out again. Arc's own server forgets a payment after about a week, so the page and the command line now ask a second public server too.
- Two libraries updated to the versions that fix their published warnings.

## 1.9.1, 30 December 2026
- The practice swap says that it is priced today. That is why its minimum differs a little from the front page, which shows the price of 24 December.
- "Lost" means the same everywhere: at least 0.5% and ten cents below the real price.
- The 24-hour run carries its date.
- New pictures in the README, the tour and the add-on's page, after the shorter pages of 1.9.0.

## 1.9.0, 30 December 2026
- **Fewer words on every page.** Numbers, times and buttons say what sentences said before, and the details open with a press. The test-money labels are all still in sight.
- The front page's proof is two times on a clock: Halley writes its price at 06:30:02, and somebody loses $5.88 at 06:30:14.
- The add-on's notice (1.6.3) is a short list: what your money is worth now, what the site accepts, and what you could lose.
- Checking an account no longer suggests that Halley would have stopped every loss it shows.

## 1.8.1, 30 December 2026
- **The practice swap shows the loss first.** Press Swap without Halley, see the $21.28 go, and press again with it. What Halley says now has its own place between the exchange and the wallet, and covers nothing.
- The add-on's notice says how much you could lose, that it leaves 0.5% for small moves, and that a cancelled swap can cost a tiny network fee.
- Less to read on every page. The front page's proof opens with the price that came 12 seconds before a loss.
- Who lost, and where: how much of it was one account, and what Halley does for the other nine.

## 1.8.0, 30 December 2026
- **From dollars to euros.** We took the 15 such swaps at Soroswap from 23 to 30 December, and ran the 11 that we could rebuild exactly again. The one that lost $5.88 is cancelled, and all ten fair ones go through. Halley's price was on Stellar 12 seconds before that loss. `node apps/cli/src/euros.ts --verify`
- **Who lost, and where:** the 120 losses that we checked, back to September, came from ten accounts. `node apps/cli/src/two-prices.ts` now counts them by place.
- The code example stops when there is no fresh price, so that nobody signs an unprotected payment by mistake.
- The first button on the front page lets you try a swap, with nothing to install.

## 1.7.5, 30 December 2026
- **A shorter address: [gethalley.up.railway.app](https://gethalley.up.railway.app).** The same server, accounts and receipts. The add-on asks the new address, so download it again if you had it.

## 1.7.4, 30 December 2026
- On a server with half a gigabyte of memory, the private step proves with one thread. That takes longer and needs less room.

## 1.7.3, 30 December 2026
- **Halley runs on a smaller server.** It asks its database only what may have changed: 1,305 questions in five minutes instead of 8,543. The trips, checks and pages are the same.
- `/v1/ready` also says how much processor time was used.

## 1.7.2, 30 December 2026
- `minimatch`, a helper of the web server's file reader, is now the version without the flaw in GHSA-p9q2-3w37-w9wr.

## 1.7.1, 30 December 2026
- The arrows under the cards stay clear of the edges on a narrow phone.

## 1.7.0, 30 December 2026
- **A new website.** The front page is a pile of round sheets that slide over each other. On the first one lies a hand of seven real swaps that lost money: flick through them, and switch Halley on. The next sheets are the three ways to use it, a check of your own swaps, the thirty swaps that we ran again, and a place to break it in secret.
- **Every way to use it is on the front page:** the add-on, pasting a payment, and one line in an app. Asking what an account lost gives its answer right there.
- **Smoother on a slow phone.** Writing a number with its commas loaded the browser's rules for every language, and that stopped a scroll for most of a second. The site now writes its numbers and days itself.
- The menu floats, at the thumb on a phone.

## 1.6.2, 29 December 2026
- The thirty real swaps ran again by the price rule that Halley uses since 1.5.0. It stops 12 of the 15 losses, $39.51 of $40.94, and lets all 15 fair swaps through. The 15 of 15 that we showed came from the stricter rule before it, and stands beside it now.
- The front page leads to the add-on.

## 1.6.1, 29 December 2026
- The add-on page reads well with a screen reader too: each link belongs to its own result.

## 1.6.0, 29 December 2026
- **Halley in your browser.** An add-on for Chrome, Edge and Brave. Press Swap on Soroswap or Aquarius, and your wallet opens with a fair minimum in the payment. For Varial (once called Freighter) and LOBSTR. It holds no key. In `apps/addon`.
- **Pressed on Soroswap's own test site.** The pool paid 26.84 lumens for 10 dollars worth about 91. With the add-on, Stellar cancelled the swap and the dollars stayed.
- **Aquarius's new way to swap.** Its site now sends one swap over several ways at once (`swap_split`). Halley reads and fixes those too, also when the pools share their code (CAP-85). Pressed on its own test site: the bad swap was cancelled.
- **Try it without installing**, on the new page **/addon**: the same code between a practice exchange and a practice wallet, at the price of this minute.

## 1.5.0, 29 December 2026
- **A fairer price, learned from our own record.** In its first hours, the price that Halley writes on Stellar would have cancelled 14 fair swaps out of 85 at 0.5%. Euros are a little cheaper on Stellar than outside. So each price now also carries what Stellar's own exchange just paid, in the same transaction, and Halley takes the lower of the two, at most 1% under the price outside.
- **Tried first on 9,291 real swaps.** It catches the same losses, and wrongly refuses 369 fair swaps instead of 680. `node apps/cli/src/two-prices.ts` counts them again.
- The swaps that were marked by the older rule stay on the page, counted on their own.

## 1.4.1, 29 December 2026
- **The trips follow our own rule on Stellar's exchange.** The least they accept now comes from what the money is worth outside, less 3%, and no longer from the offer. In 24 hours, 4 of 24 long trips had stopped because a test price moved within seconds. In three of them the test exchange had offered about 0.01 euros for a dollar, and the trip had taken it. An offer like that is now refused, and the trip says why.
- **A new test account is used only once Stellar's servers know it.** That had stopped one trip.

## 1.4.0, 29 December 2026
- **The guard trades on Aquarius too.** The hourly trip now asks Soroswap, Aquarius and Stellar's own exchange, and the guard judges the better pool. Every copy gets it when it starts: a new version of the rules, with the same limits and one more place.
- **It notices when the code that all Aquarius pools share is changed** (CAP-85), and stops the trade.
- **Fix a payment** says so when the text is not a payment.

## 1.3.0, 29 December 2026
- **Fix a payment before you sign it.** Halley writes the fair price into an unsigned swap as the least you accept, and changes nothing else. If less would arrive, Stellar cancels it. For Soroswap, Aquarius and Stellar's own exchange. On the new page **Fix**, and with `halley.protect(payment)` in the client.
- **Thirty real swaps, run again** on the test network with that minimum. The 15 that lost money were cancelled, and the 15 fair ones went through. `node apps/cli/src/thirty.ts --verify` asks Stellar about each.
- **A real wallet with it inside.** Varial, the Stellar wallet that used to be called Freighter, with a fair minimum on its signing screen. GitHub builds it and signs in a real browser. In `examples/varial`.
- **Our price is on record first.** Every minute Halley writes its price on Stellar's test network, and every real swap after it marks that price. On the Swaps page, at `/v1/marks` and `/v1/price`. `pnpm orbit marks` checks the marks against Stellar.

## 1.2.2, 29 December 2026
- A page opened in a tab behind another one loads as soon as you look at it. Some pages kept waiting for ever.

## 1.2.1, 29 December 2026
- The way to your account is on the front page and the Swaps page from the first moment, also while a server that has just started is still reading the week.

## 1.2.0, 29 December 2026
- **Check your account.** Paste a Stellar account and see what its own swaps lost in up to 90 days, each next to the real price. It reads swaps at exchanges and the ones inside payments. No wallet, no key. At `/account`, `/v1/accounts/{who}/swaps`, `accountSwaps` in the client, and `pnpm orbit swaps <account>`.
- A secret key that somebody pastes by mistake never leaves the page.

## 1.1.1, 28 December 2026
- A saved trial opens at once, also from `/v1/experiments/{id}`.
- On a phone, the count of this week's swaps stays on one line.

## 1.1.0, 28 December 2026
- Real swaps, checked. Halley reads what people really swapped on Soroswap and Aquarius in the last seven days, and says which got 0.5% or more too little. On the new page **Swaps**, at `/v1/swaps`, and with `pnpm orbit swaps`.
- The front page tells one of them: 24 December, $21.28 gone.
- We ran that swap again with test money, with Soroswap's own code and the same amounts. It paid the same to the last digit, and Halley refused it. `pnpm orbit experiment --scenario real-swap`.
- The README is short. The tour, the proof and the ways to use Halley have pages of their own.

## 1.0.8, 28 December 2026
- When Stellar's test server says that it is broken itself, Halley asks again for up to three minutes. Before, one such answer counted as a refusal.
- The README links the full walkthrough and the short film.

## 1.0.7, 28 December 2026
- The front page says which 24 hours its count of 288 laps is from.

## 1.0.6, 28 December 2026
- The graphics chip moves the floating pieces, so the front page stays smooth on a weak computer too.
- New pictures of the front page in the README.

## 1.0.5, 28 December 2026
- The front page scrolls like any other. The story of a pool that cheats plays by itself beside the ring, and you can press any part of it.
- Small pieces float behind the ring and make room for the mouse. They rest when nobody looks, and for people who ask for less motion.
- Every page says less. Long lists open when you ask for them.

## 1.0.4, 27 December 2026
- The Send page keeps still while slower answers arrive. What each place takes at most is behind one line, and expired quotes stay in view, marked as expired.
- The payout example runs right after `git clone`, with nothing to install.
- The check of every page also works on a new copy that has no finished rounds yet.

## 1.0.3, 27 December 2026
- The front page and the README open with the same line again: one dollar, in permanent orbit around Stellar. If it stops, you know exactly where.
- In the table of routes, two answers next to each other no longer touch in a narrow window.
- On a phone, every link on the front page is at least 44 pixels high.

## 1.0.2, 27 December 2026
- Open a saved Pool C test from the front page. Compare both orders, then check the minimums, transfers and transaction order against Stellar.
- See each venue’s quote for the amount you entered. An expired example is available if the live check has no answer.
- The payout client compares minimums down to the last base unit. The website clears a previous answer when a new request fails.
- `pnpm testnet:verify` now checks the original deployment and the public one. The offline demo says when it skipped the Rust tests.
- The December 25 alert about the three-currency route is marked as our own pricing mistake.

## 1.0.1, 27 December 2026
- The front page and the README tell the story to one person: somebody who holds dollars and pays out euros.
- What the wrong way costs right now on the real network, for $100, $1,000 and $10,000. Also as a live picture for a README: `/v1/losses.svg`.
- `waysToEuros` in the client, and in `/v1/mirror` the hours of the last day in which a way lost too much.

## 1.0.0, 27 December 2026
The first release. Built between 23 and 27 December 2026.

**27 December**
- The receipts of visitors' dollars and of the long trips get a quantum-safe signature. A contract on Stellar checks it and stamps them. It uses what Protocol 30 brought.
- `halley-sdk`, a client that other projects install with one command. `mayPay` answers one question: may this payment go out now?
- The page moves: the dollar leaves a trail, the ring draws itself, numbers count up. Who asks for less motion gets none.
- The README is a walk through everything, with pictures.

**26 December**
- **Break it in secret.** Anyone takes a private copy of the route, breaks one of 12 things with a key that only their browser has, and Halley says what it was.
- `exam.mjs` marks our answers on Stellar's own records, in one file, without our code.
- A new look: one ring, one dollar. The first visit fetches less than 200 KB.
- "Can I send this now?" for the real network, with the least you should accept.
- The incident of 6 December, played back beside those of February and August.
- Planted mistakes: do our tests notice when the code is wrong?

**25 December**
- The public link. Since then a dollar leaves every 5 minutes, by itself, and a long trip every hour.
- A server that hangs ends itself and starts again. A dollar that was away is fetched home.
- Signed alerts when a route stops and when it opens again.

**24 December**
- Long trips through Stellar's exchange, Soroswap, Blend, Circle's bridge, x402, MPP, confidential tokens and smart accounts.
- The website, the guides, one command that checks every claim, and automatic checks on Linux, macOS and Windows.

**23 December**
- The first dollar went out on Stellar's test network and came home.
- The guard, the rules, the lap record and the treasury that asks first.
