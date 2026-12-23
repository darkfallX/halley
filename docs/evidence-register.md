# Evidence register

Facts checked by running something, with the date. Anything not listed here is unproven.

## Gate G0, 23 Dec 2026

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
| Section 7.3 fixture values | All 12 outputs and all 3 closed-loop values recomputed and match | Integer arithmetic in Python |
| February anomaly | One trade at 00:10:21 UTC, price 106.7373, 5.35 USDC. Next recorded trade 36 seconds later at 1.0570 | Horizon trades |

## Gates G1 and G2, 23 Dec 2026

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
| First lap | 1.0000000 out, 0.9939980 home, exactly the section 7.3 value. Ledgers 6399927 and 6399935 | `evidence/7ea12679-2ebd-498a-b7b8-29c868fa6699` |
| Second lap | 0.9939563 home. Lower because the first lap moved the shallow pool's price | `evidence/df378203-2f7c-46e5-88c5-617339bf159a` |
| Recorded refusal | 10,000 through the shallow pool refused with code 14, and no tokens moved, on both laps | Horizon |
| Receipt check | 10 of 10 checks pass on both laps. A copy with one changed number fails 2 checks | `pnpm orbit verify` |
| Crash after broadcast | The restarted worker found the payment by its hash. The account shows one trade, not two | `apps/cli/src/crash-drill.ts` |
| Treasury | Traded 1 unit, which the last lap covered (`d8997a13...`), and refused 2 units with code 24 (`cdb82399...`) | `apps/cli/src/treasury-drill.ts` |

**Limits**
- Both laps used our own lab pools and lab tokens. No real app has been touched.
- We run all the reporters and both price feeds, so they are one party, not independent ones.
- Each lap was started by hand. Nothing runs unattended yet.
- The first receipt's fee total leaves out the refusal's fee. Fixed before the second lap.
- A lap takes 80 to 110 seconds from start to receipt, which is slow for a judge.
- Rent: the first user of a new contract paid 5.86 test XLM, and the treasury's first trade 2.90. Later trades cost about 0.03. The likely cause is `keep_alive` extending storage for 30 days. The operator should pay this, not a user.

## Open prerequisites
- Move storage rent from users to a scheduled operator job.
- No hosting is chosen, so nothing can run around the clock yet.
- Circle's sandbox answered 200, but no bridge transfer has been attempted.
