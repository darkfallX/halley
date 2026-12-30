/**
 * Can everyone use every page? Checks each one in both colours, on a phone and on a desktop, in a real browser.
 * Needs a running server and Chrome or Edge. Run: pnpm check:access [--server http://127.0.0.1:8787] [--only /fly] [--moving] [--sabotage]
 */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { Halley, REAL_LOSS } from '@orbit/sdk'
import { EXAMPLE } from '../src/words.ts'
import { Browser, STARTED } from './browser.ts'
import { isExpected, leadsNowhere } from './judge.ts'

const { values } = parseArgs({
  options: {
    server: { type: 'string', default: 'http://127.0.0.1:8787' },
    only: { type: 'string' },
    moving: { type: 'boolean' },
    sabotage: { type: 'boolean' },
  },
})
const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const halley = new Halley(values.server)
const recorded = await halley.recorded()
const trial = recorded.find(r => r.kind === 'experiment')?.id
/** Pages about one thing that is over. A new copy may not have one of each yet, and then says so. */
const OVER: [what: string, page: string, id: string | undefined][] = [
  ['receipt', '/receipt/', recorded[0]?.id],
  ['finished trial', '/break/', trial],
  ['finished trip', '/fly/', (await halley.status()).lastLap?.id],
  ['finished round', '/round/', (await halley.rounds()).latest.find(r => r.mark)?.id],
  ['finished plan', '/plan/', (await halley.comparisons())[0]?.id],
]
const PAGES = [
  `/round/${EXAMPLE}`,
  '/',
  '/fly',
  '/size',
  '/break',
  '/incidents',
  '/fix',
  '/addon',
  '/swaps',
  '/account',
  `/account/${REAL_LOSS.tx}`,
  '/build',
  ...OVER.flatMap(([, page, id]) => (id ? page + id : [])),
  '/nowhere',
].filter(p => !values.only || p === values.only || p.startsWith(`${values.only}/`))
for (const [what, , id] of OVER) if (!id) console.log(`Not looked at: there is no ${what} here.`)
if (!PAGES.length) throw new Error(`there is no page called ${values.only}`)
const LOOKS = [
  { name: 'desktop, dark', width: 1440, height: 900, theme: 'dark' },
  { name: 'desktop, light', width: 1440, height: 900, theme: 'light' },
  { name: 'phone, dark', width: 375, height: 812, theme: 'dark' },
  { name: 'phone, light', width: 375, height: 812, theme: 'light' },
] as const

type Finding = { id: string; impact: string; help: string; nodes: { target: string[]; html: string; failureSummary?: string }[] }
const found = new Map<string, Set<string>>()
const report = (what: string, where: string) => (found.get(what) ?? found.set(what, new Set()).get(what)!).add(where)
let checks = 0

/** Goes through the page with the Tab key alone. Every stop must be named, on the screen and easy to see. */
async function walk(browser: Browser, where: string) {
  const seen = new Set<string>()
  for (let presses = 0; presses < 150; presses++) {
    await browser.key('Tab')
    const stop = await browser.run<{ key: string; name: string; problem: string | null } | null>(`(async () => {
      // The page may glide to it, and a slow computer starts that late. Where it comes to rest is what counts.
      const onScreen = () => { const r = document.activeElement.getBoundingClientRect(); return r.bottom >= 0 && r.top <= innerHeight }
      for (let still = 0, at = -1, tries = 0; (still < 6 || !onScreen()) && tries < 180; tries++) {
        await new Promise(requestAnimationFrame)
        still = scrollY === at ? still + 1 : 0
        at = scrollY
      }
      const e = document.activeElement
      if (!e || e === document.body) return null
      const all = [...document.querySelectorAll('*')], r = e.getBoundingClientRect(), s = getComputedStyle(e)
      const name = (e.getAttribute('aria-label') || e.labels?.[0]?.textContent || e.textContent || e.title || '').trim().slice(0, 40)
      let seen = 1
      for (let up = e; up; up = up.parentElement) seen *= Number(getComputedStyle(up).opacity)
      const problem = !name ? 'has no name' : r.width < 1 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth ? 'is not on the screen' : seen < 0.6 ? 'is too faint to see' : s.outlineStyle === 'none' || parseFloat(s.outlineWidth) < 2 ? 'does not show that it is chosen' : null
      return { key: String(all.indexOf(e)), name: name || e.outerHTML.slice(0, 80), problem }
    })()`)
    if (!stop || seen.has(stop.key)) break
    seen.add(stop.key)
    checks++
    if (stop.problem) report(`With the keyboard: "${stop.name}" ${stop.problem}`, where)
  }
  return seen.size
}

/**
 * The rule set cannot judge words that lie over something drawn, such as the ring. So we take the words away, look at what is
 * behind them, and compare. Nineteen of twenty points behind the words must be far enough from their colour.
 */
async function overAnything(browser: Browser, targets: string[], where: string) {
  for (const target of targets) {
    const words = await browser.run<{
      x: number
      y: number
      width: number
      height: number
      color: number[]
      large: boolean
      text: string
    } | null>(`(async () => {
      const e = document.querySelector(${JSON.stringify(target)})
      if (!e || !e.innerText?.trim()) return null
      document.documentElement.style.scrollBehavior = 'auto'
      e.scrollIntoView({ block: 'center' })
      await new Promise(done => setTimeout(done, 900))
      const range = document.createRange()
      range.selectNodeContents(e)
      const r = range.getBoundingClientRect(), s = getComputedStyle(e), size = parseFloat(s.fontSize), color = s.color
      for (let up = e; up; up = up.parentElement) if (parseFloat(getComputedStyle(up).opacity) < 0.98) return null // still fading in or out
      if (r.width < 4 || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) return null
      // Another card or sheet may lie over it. Nobody reads it there, so there is nothing to judge.
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      if (top && !e.contains(top) && !top.contains(e)) return null
      // The words inside it go too: a big number beside a small label is not what lies behind the label.
      e.insertAdjacentHTML('afterbegin', '<style id="wordless">[data-wordless], [data-wordless] * { color: transparent !important; text-shadow: none !important; transition: none !important }</style>')
      e.dataset.wordless = ''
      // On a busy computer the letters are still in the picture until the page has drawn itself again.
      for (let frames = 0; frames < 3; frames++) await new Promise(requestAnimationFrame)
      await new Promise(done => setTimeout(done, 120))
      return { x: r.x, y: r.y, width: r.width, height: r.height, color: color.match(/[\\d.]+/g).slice(0, 3).map(Number), large: size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700), text: e.innerText.trim().slice(0, 40) }
    })()`)
    if (!words) continue
    const { x, y, width, height } = words
    const { data } = await browser.send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
    const contrast = await browser.run<number | null>(`(async () => {
      const e = document.querySelector(${JSON.stringify(target)}), wordless = document.querySelector('#wordless')
      // News came in and this part was drawn again meanwhile. Then the picture does not show what lies behind it.
      if (!e || !wordless) return null
      delete e.dataset.wordless
      wordless.remove()
      const image = new Image()
      image.src = 'data:image/png;base64,${data}'
      await image.decode()
      const c = new OffscreenCanvas(${Math.ceil(width)}, ${Math.ceil(height)}).getContext('2d')
      c.drawImage(image, ${-x}, ${-y})
      const light = ([r, g, b]) => [r, g, b].map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
      const ours = light(${JSON.stringify(words.color)}), { data } = c.getImageData(0, 0, ${Math.floor(width)}, ${Math.floor(height)}), all = []
      for (let i = 0; i < data.length; i += 4 * 7) { const behind = light([...data.slice(i, i + 3)]); all.push((Math.max(ours, behind) + 0.05) / (Math.min(ours, behind) + 0.05)) }
      return all.sort((a, b) => a - b)[Math.floor(all.length / 20)]
    })()`)
    if (contrast === null) continue
    checks++
    measured++
    lowest = Math.min(lowest, contrast)
    if (contrast < (words.large ? 3 : 4.5))
      report(`Hard to read over what is behind it: "${words.text}" has a contrast of ${contrast.toFixed(1)}`, where)
  }
}
let [measured, lowest] = [0, Infinity]

for (const look of LOOKS) {
  const browser = await Browser.open({ ...look, calm: !values.moving })
  for (const page of PAGES) {
    const where = `${page.replace(/[0-9a-f-]{36}/, '…')} (${look.name})`
    await browser.go(values.server + page)
    const ready = () =>
      browser.until(`${STARTED} && !document.querySelector('.state .dot')`, 60).catch((error: Error) => report(error.message, where))
    await ready()
    // Some parts ask for their news only when somebody is on the way to them. So go past all of them once.
    await browser.run(`(async () => {
      document.documentElement.style.scrollBehavior = 'auto'
      for (let y = 0; y < document.body.scrollHeight; y += innerHeight / 2) {
        scrollTo(0, y)
        await new Promise(done => setTimeout(done, 120))
      }
      scrollTo(0, 0)
      document.documentElement.style.scrollBehavior = ''
    })()`)
    await ready()
    await browser.run('new Promise(done => setTimeout(done, 1200))')
    // Faults put in on purpose, to show that this check can find them.
    if (values.sabotage)
      await browser.run(
        `document.querySelector('main, #content').insertAdjacentHTML('afterbegin', '<img src="/icon.svg"><button style="outline:none!important"></button><p style="color:#999;background:#aaa">Hard to read</p><i class="dot"></i>')`,
      )
    await browser.run(axe)
    const { violations, unsure, passes } = await browser.run<{ violations: Finding[]; unsure: string[]; passes: number }>(
      `axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }).then(r => ({ violations: r.violations, unsure: r.incomplete.filter(i => i.id === 'color-contrast').flatMap(i => i.nodes.map(n => n.target[0])), passes: r.passes.length }))`,
    )
    checks += passes
    for (const v of violations)
      for (const n of v.nodes)
        report(
          `${v.help} [${v.id}, ${v.impact}]: ${n.target.join(' ')} ${n.html.slice(0, 110)}${v.id === 'color-contrast' ? ` ${/contrast of [\d.]+/.exec(n.failureSummary ?? '')?.[0] ?? ''}` : ''}`,
          where,
        )
    await overAnything(browser, unsure, where)
    await browser.run('scrollTo(0, 0)')
    const stops = await walk(browser, where)
    const moving = await browser.run<number>(`document.getAnimations().filter(a => a.playState === 'running').length`)
    if (moving && !values.moving) report(`${moving} thing(s) keep moving although the visitor asked for less motion`, where)
    console.log(`${where}: ${passes} rules passed, ${violations.length} broken, ${stops} stops with the Tab key`)
  }
  // The same page made four times as large on a 1280-wide screen leaves 320.
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true })
  if (look.name === 'phone, dark')
    for (const page of PAGES) {
      await browser.go(values.server + page)
      await browser.until(`${STARTED} && !document.querySelector('.state .dot')`, 60).catch(() => {})
      await browser.run('new Promise(done => setTimeout(done, 800))')
      const wide = await browser.run<number>('document.documentElement.scrollWidth')
      checks++
      if (wide > 320) report(`The page is ${wide} wide on a 320-wide screen, so it scrolls sideways`, page)
    }
  if (look.name === 'desktop, dark') {
    // Going to another page inside the site must be noticed by someone who cannot see it.
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    await browser.go(values.server)
    await browser.until(STARTED, 30)
    await browser.run('new Promise(done => setTimeout(done, 1500))')
    await browser.run(`document.querySelector('#content a[href^="/fix"]').click()`)
    const onTheTitle = `document.activeElement?.tagName === 'H1'`
    checks++
    // The first visit fetches the page's code, which takes as long as the connection is slow.
    const moved = await browser.until(onTheTitle, 20).catch(() => null)
    if (moved === null) report('After a link inside the site, the keyboard stays where it was', 'every page')
    // The page of a round has no title before its answer is there. The recorded one is in every copy, also a new one.
    if (PAGES.some(p => p.startsWith('/round/'))) {
      await browser.run(`document.querySelector('.bar .logo').click()`)
      await browser.until(`document.querySelector('#content a[href="/break"]')`, 30)
      await browser.run(`document.querySelector('#content a[href="/break"]').click()`)
      await browser.until(`document.querySelector('#content a[href="/round/${EXAMPLE}"]')`, 30)
      await browser.run(`document.querySelector('#content a[href="/round/${EXAMPLE}"]').click()`)
      await browser.until(`location.pathname.startsWith('/round/') && document.querySelector('#content .ring h1')`, 30)
      await browser.run('new Promise(done => setTimeout(done, 500))')
      checks++
      if (!(await browser.run<boolean>(onTheTitle))) report('When the title comes later, the keyboard loses its place', 'every page')
    }
  }
  if (PAGES.includes('/nowhere')) {
    checks++
    if (!browser.problems.some(leadsNowhere)) report('An address that leads nowhere does not answer 404', look.name)
  }
  for (const problem of new Set(browser.problems.filter(p => !isExpected(p, trial)))) report(`The page complained: ${problem}`, look.name)
  await browser.close()
}
for (const [what, places] of found) console.log(`\n! ${what}\n    ${[...places].join('\n    ')}`)
console.log(
  `\nWords over something drawn: ${measured} measured, ${measured ? `lowest contrast ${lowest.toFixed(1)}` : 'so nothing to compare'}.`,
)
console.log(`${checks} checks, ${found.size} different problem(s).`)
process.exitCode = found.size ? 1 : 0
