/** Runs inside the site's own page, before the site does. It holds no key and asks nobody anything: its other half does. */
import type { PriceNow } from '@orbit/sdk'
import { ASK, PRICE, SAID } from './names.ts'
import { watch } from './watch.ts'

const tell = (name: string, detail: string) => document.dispatchEvent(new CustomEvent(name, { detail }))

watch(window, {
  price: () =>
    new Promise<PriceNow | 'leave it' | null>(done => {
      const id = crypto.randomUUID()
      const hear = (event: Event) => {
        const answer = JSON.parse((event as CustomEvent<string>).detail)
        if (answer.id !== id) return
        document.removeEventListener(PRICE, hear)
        done(answer.price)
      }
      document.addEventListener(PRICE, hear)
      tell(ASK, id)
    }),
  said: said => tell(SAID, JSON.stringify(said)),
})
