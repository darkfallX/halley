/** The add-on's own half on the page. The site cannot reach into it. It keeps a price ready, and it shows what happened. */
import type { PriceNow } from '@orbit/sdk'
import { ASK, HERE, type Kept, PRICE, SAID } from './names.ts'
import { hideNotice, showLine, showNotice } from './notice.ts'
import { priceKeeper } from './ready.ts'
import type { Said } from './watch.ts'

const kept = (): Promise<Kept> => chrome.storage.local.get(['off', 'checked', 'raised'])
const prices = priceKeeper(async () => ((await kept()).off ? null : chrome.runtime.sendMessage('price')))
let leaveNext = false

async function price(): Promise<PriceNow | 'leave it' | null> {
  if ((await kept()).off) return 'leave it'
  if (leaveNext) {
    leaveNext = false
    showLine('Left alone.', 'This swap goes to your wallet as the site wrote it.')
    return 'leave it'
  }
  if (!prices.ready()) showLine('One moment.', 'Halley is fetching the price. Then your wallet opens.')
  return prices.get()
}

document.addEventListener(ASK, async event => {
  const id = (event as CustomEvent<string>).detail
  hideNotice()
  // After an update, the old half on an open page cannot ask any more. Then there is no price, and the site's own payment goes on.
  const answer = await price().catch(() => null)
  document.dispatchEvent(new CustomEvent(PRICE, { detail: JSON.stringify({ id, price: answer }) }))
})
document.addEventListener(SAID, async event => {
  const said: Said = JSON.parse((event as CustomEvent<string>).detail)
  showNotice(said, () => (leaveNext = true))
  const { checked = 0, raised = 0 } = await kept()
  await chrome.storage.local.set({ checked: checked + 1, raised: raised + (said.answer === 'raised' ? 1 : 0) })
})
document.documentElement.dataset[HERE] = 'on'

// Only while somebody looks at the page.
const refresh = () => void (document.visibilityState === 'visible' && prices.refresh())
refresh()
setInterval(refresh, 45_000)
document.addEventListener('visibilitychange', refresh)
