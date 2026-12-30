# A walk through everything

Every page of Halley, in the order a visitor meets them. No account, wallet or key is needed. [Open it](https://orbitapi-production-374bf4ee.up.railway.app).

## 1. Flick through real losses

[Open Halley](https://orbitapi-production-374bf4ee.up.railway.app). Each card is a real swap that lost money in one week of December. Other people made them. Press **With Halley**: we ran the same swaps again with test money, and the black cards are the ones that Stellar cancelled. One stays white, because we missed it. Scroll on for the three ways to use Halley, a check of your own swaps, and all thirty swaps that we ran again.

[![The front page: get a fair price, or keep your money. A hand of real swaps, and the largest lost $21.28](pictures/home.webp)](https://orbitapi-production-374bf4ee.up.railway.app)

## 2. Fix a payment before you sign it

Open [Fix a payment](https://orbitapi-production-374bf4ee.up.railway.app/fix), then **Try a real one**. It is the swap of 24 December, and its app asked for 387.19. Halley puts in the real price, less 0.5%. Stellar then cancels the swap if less would arrive. Paste an unsigned swap of your own and it does the same, in your browser.

[![Fix a payment: 407.75 or nothing](pictures/fix.webp)](https://orbitapi-production-374bf4ee.up.railway.app/fix)

[The add-on](https://orbitapi-production-374bf4ee.up.railway.app/addon) does the same by itself, on the exchanges that people already use. Press **Swap** on the practice exchange there, without Halley and with it.

[![Soroswap's test site says that something went wrong. Beside it, Halley says why: 91.09 XLM, or nothing](pictures/addon.webp)](https://orbitapi-production-374bf4ee.up.railway.app/addon)

The Fix page also has the thirty real swaps that we ran again, and the same check on a wallet's signing screen.

![The wallet's signing screen. The app asks for 387.19, it is worth 409.63, ask for at least 407.58](pictures/wallet.webp)

## 3. See what real swaps lost
[Swaps](https://orbitapi-production-374bf4ee.up.railway.app/swaps) reads the last seven days of real swaps on Soroswap and Aquarius, and puts each next to what the same money was worth on Stellar's own exchange. Every line links to the swap itself. These swaps are not ours. The big one of 24 December [was run again](https://orbitapi-production-374bf4ee.up.railway.app/break/ad416415-8445-4073-bc17-96698573582a) with test money.

![15 real swaps lost money this week, out of 1,893 that we could check](pictures/week.webp)

Further down, [our price is on record first](https://orbitapi-production-374bf4ee.up.railway.app/swaps#marks): written on Stellar every minute, and marked by the real swaps that come after it.

![Our price is on record first: 415 prices written, 107 real swaps marked](pictures/marks.webp)

**[Check your account](https://orbitapi-production-374bf4ee.up.railway.app/account)** does the same for one account: paste it, and see what its own swaps lost in up to 90 days, also the ones inside payments. No account at hand? [Take the one behind the swap of 24 December](https://orbitapi-production-374bf4ee.up.railway.app/account/63f6a405df8d59937b33b7ef613c71f753fb83422da3de7178669c6d2d8431d0).

The Swaps page also shows [what the wrong way costs now](https://orbitapi-production-374bf4ee.up.railway.app/swaps#losses), for $100, $1,000 and $10,000. [As a live picture](https://orbitapi-production-374bf4ee.up.railway.app/v1/losses.svg).

## 4. Change a pool

Open [Break it in secret](https://orbitapi-production-374bf4ee.up.railway.app/break) and press **Take a copy**. You get a separate copy of the test route. Your browser creates the key that can change it. Pick one of 12 faults or leave the route healthy.

| Choose what to change | Set how much |
|---|---|
| ![The ring lets you pick a pool, a price, a token or nothing](pictures/choose.webp) | ![Choosing a shortfall on Pool C](pictures/size.webp) |

## 5. Follow the test dollar

Your browser submits the change directly to Stellar. On a healthy route, Pool A turns a test dollar into euros and Pool C turns it back. In [the saved round](https://orbitapi-production-374bf4ee.up.railway.app/round/7c3646d2-5147-44c5-a341-89d16b0f069e), Halley identified Pool C and the 25% shortfall about seven seconds after the change. That time excludes setup.

## 6. Compare the payments

Below the ring you can see what happened to the two orders for 100 test euros and what the treasury did next.

![The direct swap delivered 74.55 test dollars. The guard reversed the other swap. The treasury sat this one out.](pictures/money.webp)

## 7. See which checks caught it

After the change, the pool was up, prices agreed, the offer looked fair and the call could succeed. Only the simulation that counted what would arrive raised the alarm.

![Four checks missed the shortfall. The balance simulation caught it.](pictures/checks.webp)

## 8. Check the order on Stellar

The transactions establish when the change, refusal and answer landed. Once the change lands it’s public. A ledger can’t tell you when a server first read it.

![The handover, the change, the refused lap and the answer each link to a Stellar transaction](pictures/order.webp)

## 9. Check a payout

Open [Can I send this now?](https://orbitapi-production-374bf4ee.up.railway.app/size) to ask about an amount. Halley only reads mainnet. A **go** gives you the route, expected amount and the smallest amount to accept. **Wait** means there’s a reason to hold off. **Cannot tell** means we couldn’t establish an answer.

| The quote on 27 December | The three offers for that payout |
|---|---|
| ![A 1,000 USDC quote with the exact EURC minimum](pictures/send.webp) | ![The highest and lowest offers differed by just over 106 EURC](pictures/example.webp) |

## 10. Send a dollar of your own
[Send one](https://orbitapi-production-374bf4ee.up.railway.app/fly) and watch it live. How long it takes depends on the test network. On the same page you see the public dollar's last 50 laps, and the long trips through real apps.

| Your dollar, home | The public dollar |
|---|---|
| ![Your dollar is home](pictures/back.webp) | ![The public dollar, with a gold dot for each of its last 50 laps](pictures/public.webp) |

## 11. Try to cheat a receipt
Every trip leaves signed files. Your browser checks them. Press **Try to cheat** and it changes one digit. Watch the ring break. Your dollar's receipt is also stamped on Stellar a few seconds later, by a contract that checks a quantum-safe signature.

| It all adds up | One digit changed | Stamped on Stellar |
|---|---|---|
| ![It all adds up: 13 of 13 signatures, 37 of 37 files, 88 of 88 transactions](pictures/receipt.webp) | ![One digit was changed, and the browser noticed](pictures/cheat.webp) | ![Stamped on Stellar with a quantum-safe signature](pictures/stamp.webp) |

## 12. Play back a real incident
[Three incidents of 2026](https://orbitapi-production-374bf4ee.up.railway.app/incidents), second by second, from Stellar's own ledgers. Press **First loss** and see who would have said stop.

![22 February 2026, just before the first loss. Trust the newest price from the feed: fine. Would a dollar come home: stop, first said 10 minutes before the first loss](pictures/february.webp)

## And on a phone
<p>
<img src="pictures/phone-home.webp" width="24%" alt="The front page on a phone">
<img src="pictures/phone-fix.webp" width="24%" alt="Fixing a payment on a phone: 406.04 or nothing">
<img src="pictures/phone-verdict.webp" width="24%" alt="Halley's answer on a phone">
<img src="pictures/phone-send.webp" width="24%" alt="Asking about a real payment on a phone">
</p>

We check the first visit on a phone, a desktop and a slow connection. The budget is 200 KB. [See the timed visits](visits.json).
