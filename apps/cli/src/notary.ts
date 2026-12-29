/**
 * Puts the notary for receipts on the test network, once for everybody: it needs no owner and keeps no secret, so every copy
 * of Halley can use the same one. Run: node apps/cli/src/notary.ts
 */
import { NOTARY } from '@orbit/setup'
import { putForAll } from './shared.ts'

await putForAll('receipt-notary', NOTARY)
