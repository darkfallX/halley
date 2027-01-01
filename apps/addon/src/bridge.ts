/** The add-on's own half on the page. The site cannot reach into it. It keeps a price ready, and it shows what happened. */
import type { PriceNow } from '@orbit/sdk'
import { ASK, CHOICE, HERE, type Kept, PRICE, QUESTION, SAID } from './names.ts'
import { askNotice, hideNotice, showLine, showNotice } from './notice.ts'
import { priceKeeper } from './ready.ts'
import type { Said } from './watch.ts'

const kept = (): Promise<Kept> => chrome.storage.local.get(['off', 'checked', 'raised', 'leaveUntil'])
const prices = priceKeeper(async () => ((await kept()).off ? null : chrome.runtime.sendMessage('price')))
/** Long enough to load the page again and to press Swap once more. */
const LEAVE_MS = 10 * 60_000

async function price(): Promise<PriceNow | 'leave it' | null> {
  const { off, leaveUntil = 0 } = await kept()
  if (off) return 'leave it'
  if (leaveUntil > Date.now()) {
    await chrome.storage.local.set({ leaveUntil: 0 })
    showLine('Left alone', 'This swap goes to your wallet as the site wrote it.')
    return 'leave it'
  }
  if (!prices.ready()) showLine('One moment', 'Fetching the price. Then your wallet opens.')
  return prices.get()
}

const heard = (event: Event) => JSON.parse((event as CustomEvent<string>).detail)
const reply = (name: string, id: string, answer: unknown) =>
  document.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify({ id, answer }) }))

document.addEventListener(ASK, async event => {
  const { id } = heard(event)
  hideNotice()
  reply(PRICE, id, await price().catch(() => null))
})
document.addEventListener(QUESTION, async event => {
  const { id, said }: { id: string; said: Said } = heard(event)
  // After an update, the old half on an open page cannot ask for a price any more.
  const why = chrome.runtime?.id ? said.why : 'Halley changed in the meantime. Load this page again.'
  reply(CHOICE, id, await askNotice({ ...said, why }).catch(() => false))
})
document.addEventListener(SAID, async event => {
  const said: Said = heard(event)
  showNotice(said, () => void chrome.storage.local.set({ leaveUntil: Date.now() + LEAVE_MS }))
  const { checked = 0, raised = 0 } = await kept()
  await chrome.storage.local.set({ checked: checked + 1, raised: raised + (said.answer === 'raised' ? 1 : 0) })
})
document.documentElement.dataset[HERE] = 'on'

// Only while somebody looks at the page.
const refresh = () => void (document.visibilityState === 'visible' && prices.refresh())
refresh()
setInterval(refresh, 45_000)
document.addEventListener('visibilitychange', refresh)
