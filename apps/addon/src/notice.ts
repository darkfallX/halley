import type { Said } from './watch.ts'

/** Base units as people write money. Small amounts keep three digits that count. */
export const amount = (units: string) => {
  const n = Number(BigInt(units)) / 1e7
  return n.toLocaleString('en-US', n && n < 1 ? { maximumSignificantDigits: 3 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

type Words = { title: string; about?: string; facts?: [name: string, value: string][]; more?: string; role?: 'alertdialog' }
/** What the notice says, in plain words. Null for a payment that is no swap: nobody needs to hear about that. */
export function words({ answer, why, swap, minimum, fair }: Said): Words | null {
  if (!swap) return null
  const [paid, asked] = [`${amount(swap.paid)} ${swap.from}`, `${amount(swap.minimum)} ${swap.to}`]
  if (answer === 'cannot tell')
    return {
      title: "We couldn't check this price",
      about: why,
      facts: [['The site accepts', asked]],
      more: 'Your wallet waits. If you continue, Halley does not protect this swap.',
    }
  const facts: [string, string][] = [
    [`${paid} now`, `${amount(fair!)} ${swap.to}`],
    ['The site accepts', asked],
  ]
  if (answer === 'fair already') return { title: 'Fair already', facts }
  return {
    title: `${amount(minimum!)} ${swap.to}, or nothing.`,
    facts: [...facts, ['You could lose', `${amount(`${BigInt(fair!) - BigInt(swap.minimum)}`)} ${swap.to}`]],
    more: '0.5% is left for small moves. If Stellar cancels, your money stays, less a tiny network fee. The site may only say that it failed.',
  }
}

const LOOK = `
  :host { all: initial }
  :host(.inside) { display: block }
  :host(.inside) section { position: static; width: auto; height: 100% }
  section {
    position: fixed; inset: auto 20px 20px auto; margin: 0; box-sizing: border-box; width: min(380px, calc(100vw - 32px));
    padding: 20px 22px; border: 1px solid #2f3542; border-radius: 24px; background: #0a0d14; color: #f6f7f9;
    font: 500 16px/1.45 Nunito, ui-rounded, system-ui, sans-serif; animation: come .5s cubic-bezier(.16, 1, .3, 1);
  }
  header { display: flex; align-items: center; gap: 8px; font-weight: 700 }
  i { width: 12px; height: 12px; border-radius: 50%; background: #ffb800 }
  strong { display: block; margin: 10px 0 4px; font-size: 25px; font-weight: 800; line-height: 1.15; letter-spacing: -.02em }
  p { margin: 0 }
  dl { display: grid; grid-template-columns: 1fr auto; gap: 4px 16px; margin: 10px 0 0 }
  dt { color: #a3acba }
  dd { margin: 0; font-weight: 700; text-align: right; font-variant-numeric: tabular-nums }
  small { display: block; margin-top: 8px; color: #a3acba; font-size: 14px }
  footer { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px }
  button {
    min-height: 44px; padding: 0 18px; border: 0; border-radius: 99px; background: #f6f7f9; color: #0a0d14;
    font: inherit; font-weight: 700; cursor: pointer;
  }
  button + button { background: #20252f; color: #f6f7f9 }
  button:focus-visible { outline: 3px solid #ffb800; outline-offset: 2px }
  @keyframes come { from { opacity: 0; transform: translateY(16px) } }
  @media (max-width: 480px) { section { inset: auto 16px 16px 16px; width: auto } }
  @media (prefers-reduced-motion: reduce) { section { animation: none } }
`
/** Good news goes away by itself. What needs a decision stays. */
const GONE_AFTER_MS = 9_000

let shown: HTMLElement | null = null
/** Ends a question that nobody answered. */
let giveUp = () => {}
/** What it said about one swap must not stay for the next. A swap that still waits for an answer is cancelled then. */
export function hideNotice() {
  shown?.remove()
  shown = null
  giveUp()
}

/** Shows words over everything on the page, in a part of its own that the site's looks do not reach. */
function show(
  say: Words,
  buttons: [text: string, press: (button: HTMLButtonElement) => void][],
  stays: boolean,
  inside?: HTMLElement | null,
) {
  hideNotice()
  const host = document.createElement('halley-notice')
  const root = host.attachShadow({ mode: 'closed' })
  // Many sites forbid styles that are written into the page. A sheet made here is allowed.
  const look = new CSSStyleSheet()
  look.replaceSync(LOOK)
  root.adoptedStyleSheets = [look]
  const make = <T extends keyof HTMLElementTagNameMap>(tag: T, text = '') => {
    const part = document.createElement(tag)
    part.textContent = text
    return part
  }
  const box = make('section')
  box.setAttribute('role', say.role ?? 'status')
  if (say.role) box.setAttribute('aria-label', say.title)
  if (inside) host.className = 'inside'
  else box.popover = 'manual'
  const head = make('header')
  head.append(make('i'), 'Halley')
  box.append(head, make('strong', say.title))
  if (say.about) box.append(make('p', say.about))
  if (say.facts) {
    const list = make('dl')
    for (const [name, value] of say.facts) list.append(make('dt', name), make('dd', value))
    box.append(list)
  }
  if (say.more) box.append(make('small', say.more))
  const foot = make('footer')
  for (const [text, press] of buttons) {
    const button = make('button', text)
    button.onclick = () => press(button)
    foot.append(button)
  }
  if (buttons.length) box.append(foot)
  root.append(box)
  ;(inside ?? document.documentElement).append(host)
  // Above the site's own windows, whatever it does.
  if (!inside) box.showPopover?.()
  shown = host
  const [first] = foot.children as HTMLCollectionOf<HTMLButtonElement>
  if (say.role) first?.focus({ preventScroll: true })
  if (!stays) setTimeout(() => host.remove(), GONE_AFTER_MS)
}

export const showLine = (title: string, about: string) => show({ title, about }, [], false)

/** A swap that Halley cannot protect. True: go on without it. False: cancel, and so does anything that takes the question away. */
export function askNotice(said: Said, inside?: HTMLElement | null): Promise<boolean> {
  return new Promise((done, fail) => {
    const choose = (goesOn: boolean) => () => {
      done(goesOn)
      hideNotice()
    }
    try {
      show(
        { ...words(said)!, role: 'alertdialog' },
        [
          ['Cancel', choose(false)],
          ['Continue without Halley', choose(true)],
        ],
        true,
        inside,
      )
      giveUp = () => done(false)
    } catch (error) {
      fail(error)
    }
  })
}

/** What Halley did with a swap. A raised one stays until somebody has read it. Our own practice page gives it a place inside. */
export function showNotice(said: Said, leaveNext: () => void, inside?: HTMLElement | null) {
  const say = words(said)
  if (!say) return
  if (said.answer !== 'raised') return show(say, [['OK', hideNotice]], Boolean(inside), inside)
  const leave = (button: HTMLButtonElement) => {
    leaveNext()
    button.disabled = true
    button.textContent = 'Your next swap stays as it is'
  }
  show(
    say,
    [
      ['OK', hideNotice],
      ['Leave my next swap alone', leave],
    ],
    true,
    inside,
  )
}
