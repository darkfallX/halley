# halley-sdk

Before you send money over Stellar and turn it into another coin on the way, ask [Halley](https://github.com/darkfallX/halley) if it would arrive. No dependencies. Runs in browsers and in Node 20 or newer.

```sh
npm install https://orbitapi-production-374bf4ee.up.railway.app/halley-sdk.tgz
```

```js
import { Halley, mayPay } from 'halley-sdk'

const halley = new Halley('https://orbitapi-production-374bf4ee.up.railway.app')
const answer = await mayPay(halley, { from: 'USDC', to: 'EURC', amount: '1000' })

if (answer.pay) console.log(`Send it through ${answer.place}, and accept no less than ${answer.atLeast} EURC`)
else console.log(`Not now. ${answer.why}`)
```

`mayPay` says yes only to a fresh "go" that fits your question. A "wait", a "cannot tell", a silent server, an old answer and one that makes no sense are all a no.

| Also in here | |
|---|---|
| `halley.capacity({ from, to, amount })` | How much can go right now, and where |
| `halley.status()` | Is the dollar home, or where did it stop? |
| `halley.subscribe(url, network)`, `readAlert(...)` | Signed alerts when a way stops and when it opens again |
| `halley.startLap('1')`, `halley.watch(id)` | Send a test dollar round, and follow it live |
| `halley.evidence(id)` | The signed receipt of a trip, and its quantum-safe stamp on Stellar |

Everything it can call is in [the API description](https://orbitapi-production-374bf4ee.up.railway.app/v1/openapi.json).
