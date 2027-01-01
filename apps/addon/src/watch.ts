import { type PriceNow, type Protected, protectedBy, swapInside } from '@orbit/sdk'

type Field = 'transactionXdr' | 'dataToSign'
/** Sites ask a wallet to sign by posting a message in their own page. These are the wallets that listen, and where the payment is. */
const WALLETS: Record<string, Field> = {
  FREIGHTER_EXTERNAL_MSG_REQUEST: 'transactionXdr', // Varial too: it is the same wallet with a new name
  LOBSTR_EXTERNAL_MSG_REQUEST: 'dataToSign',
}
/** Longer than this, nobody waits for a price. Then the user decides. */
export const PATIENCE_MS = 12_000

export type Said = Pick<Protected, 'answer' | 'why' | 'swap' | 'minimum' | 'fair'>
export type Help = {
  /** `leave it`: the user wants this one as the site wrote it. Null: there is no price. */
  price: () => Promise<PriceNow | 'leave it' | null>
  /** Called for a swap that now asks for a fair amount, just before the wallet gets it. */
  said: (said: Said) => void
  /** Called for a swap that we cannot protect. It waits here until the user says: true goes on without Halley, false cancels it. */
  ask: (said: Said) => Promise<boolean>
}
type Page = { postMessage: (message: any, ...rest: any[]) => void }

/** The swap in a message to a wallet, or null for everything else. Never throws: a site must work as if we were not there. */
function swapIn(message: unknown): { field: Field; payment: string } | null {
  try {
    const { source, [WALLETS[(message as any).source]!]: payment } = message as Record<string, unknown>
    const field = WALLETS[source as string]
    if (!field || typeof payment !== 'string') return null
    // Whoever signed first signed these very bytes. It is not ours to change.
    return swapInside(payment).signed ? null : { field, payment }
  } catch {
    return null
  }
}

/** What the site hears after a cancel: the answer that these wallets give when somebody says no. Each reads its own part of it. */
const cancelled = ({ source, messageId }: { source: string; messageId?: number }) => ({
  source: source.replace('REQUEST', 'RESPONSE'),
  messagedId: messageId, // their spelling
  apiError: { code: -4, message: CANCELLED },
  error: CANCELLED,
  signedTransaction: '',
  signerAddress: '',
})
export const CANCELLED = 'You cancelled this swap. Halley could not check its price.'

/** The swap with a fair minimum. Whatever goes wrong, the answer is that we cannot tell. */
function protect(price: PriceNow | null, payment: string): Protected {
  try {
    return protectedBy(price, payment)
  } catch {
    return protectedBy(null, payment)
  }
}

/**
 * Stands between a page and the wallet. A swap waits for one price and goes on with a fair minimum. Without a price it goes nowhere
 * until the user has chosen. Every other message goes on in the same moment, untouched.
 */
export function watch(page: Page, help: Help, patience = PATIENCE_MS) {
  const send = page.postMessage.bind(page)
  page.postMessage = (message, ...rest) => {
    const found = swapIn(message)
    if (!found) return send(message, ...rest)
    // A message counts as it is when it is posted, also if the site changes it afterwards.
    const kept = structuredClone(message)
    const tired = new Promise<null>(done => setTimeout(done, patience, null))
    void Promise.race([help.price(), tired])
      .catch(() => null)
      .then(async price => {
        if (price === 'leave it') return send(kept, ...rest)
        const { transaction, ...said } = protect(price, found.payment)
        if (said.answer === 'cannot tell') {
          const goesOn = await help.ask(said).catch(() => false)
          return send(goesOn ? kept : cancelled(kept), ...rest)
        }
        try {
          help.said(said)
        } catch {
          // The fair minimum counts, also when nobody could read about it.
        }
        send(transaction === found.payment ? kept : { ...kept, [found.field]: transaction }, ...rest)
      })
  }
}
