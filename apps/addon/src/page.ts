/** Runs inside the site's own page, before the site does. It holds no key and asks nobody anything: its other half does. */
import type { PriceNow } from '@orbit/sdk'
import { ASK, CHOICE, PRICE, QUESTION, SAID } from './names.ts'
import { type Said, watch } from './watch.ts'

const tell = (name: string, detail: object) => document.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(detail) }))
/** Asks the other half one thing, and waits for the answer with the same number. */
const ask = <T>(name: string, answerName: string, detail: object = {}) =>
  new Promise<T>(done => {
    const id = crypto.randomUUID()
    const hear = (event: Event) => {
      const answer = JSON.parse((event as CustomEvent<string>).detail)
      if (answer.id !== id) return
      document.removeEventListener(answerName, hear)
      done(answer.answer)
    }
    document.addEventListener(answerName, hear)
    tell(name, { ...detail, id })
  })

watch(window, {
  price: () => ask<PriceNow | 'leave it' | null>(ASK, PRICE),
  said: (said: Said) => void tell(SAID, said),
  ask: said => ask<boolean>(QUESTION, CHOICE, { said }),
})
