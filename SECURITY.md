# Security

## Report something
Please use [a private report](https://github.com/darkfallX/halley/security/advisories/new) on GitHub, not a public issue. Say what you did, what you saw and what you expected. We read every report.

You may attack your own copy (`pnpm demo`) as hard as you like, and any private copy of the route that you take on [the public link](https://orbitapi-production-374bf4ee.up.railway.app/break). That is what they are for. Please do not flood the public server.

## How Halley protects itself
| | |
|---|---|
| **Keys** | Never in the code. A copy makes its own on its first start, in `.data`, which git ignores. `pnpm check:secrets` reads every version of every file ever committed |
| **Real money** | There is no key and no way to send for the real network. The code that watches it cannot reach the code that signs. A test proves both |
| **A broken pool** | The guard counts what arrived, and Stellar undoes the whole trade if anything is missing |
| **Changed code** | The guard refuses a pool whose code has another fingerprint than the one that was approved |
| **Money that does not add up** | No dollar leaves until a person has looked |
| **Receipts** | Signed with Ed25519, and the receipts of trips also with ML-DSA-65, which a contract on Stellar checks |
| **Alerts** | Signed, dated and sent only to an address whose owner answered a challenge |
| **Libraries** | Pinned. `pnpm audit` runs with every full check |
| **The website** | A strict content policy, no trackers and no cookies |

[What we tried against ourselves](docs/evidence-register.md#trying-to-break-halley-itself-24-dec-2026).
