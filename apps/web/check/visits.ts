/**
 * Visits as a person who knows nothing: a new browser each time, nothing remembered, the front page first, then a
 * dollar of their own, sent and followed home. Half on a phone, half on a desktop, and some on a slow line.
 * The first flight may not cost more than 600 KB. `--look` leaves after that, and sends nothing.
 * Needs a running server and Chrome or Edge.
 * Run: pnpm check:visits [--server http://127.0.0.1:8787] [--visits 20] [--look] [--out docs/visits.json]
 */
import { writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { Browser, type Look } from './browser.ts'

const { values } = parseArgs({
  options: {
    server: { type: 'string', default: 'http://127.0.0.1:8787' },
    visits: { type: 'string', default: '20' },
    out: { type: 'string' },
    look: { type: 'boolean' },
  },
})
const PHONE = { name: 'phone', width: 375, height: 812 }
const DESKTOP = { name: 'desktop', width: 1440, height: 900 }
/** About what a busy mobile network gives: 1.6 megabits a second, and 150 ms for every question. */
const SLOW = { speed: 200_000, delay: 150 }
/** Everything a visitor's browser fetched before the dollar flew, in thousands of bytes. */
const MOST_KB = 600
/** What it asked for before the first flight. Null where a browser cannot draw the sky, and shows the still one. */
const BEFORE_THE_FLIGHT = `(() => {
  const flew = performance.getEntriesByName('take-off')[0]?.startTime
  if (!flew) return null
  const files = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')]
  return { flew, bytes: files.filter(f => f.startTime < flew).reduce((sum, f) => sum + f.transferSize, 0) }
})()`

type Visit = {
  look: string
  words: number
  news: number
  /** Until the dollar flew, and what had been fetched by then. */
  flew?: number
  kb?: number
  answered?: number
  home?: number
  receipt?: number
  ended: string
  problems: string[]
}
/** A dollar of their own, from the button to its receipt. */
async function sendOne(browser: Browser, visit: Visit) {
  await browser.go(`${values.server}/fly`)
  await browser.says('Send it', 60)
  await browser.press('Send it')
  const pressed = Date.now()
  await browser.until(`/^\\/fly\\/.+/.test(location.pathname)`, 60)
  visit.answered = Date.now() - pressed
  await browser.until(`/^(Home\\.|Stopped|We dropped|Called off|One part)/.test(document.querySelector('h1')?.innerText ?? '')`, 300)
  visit.ended = await browser.run<string>(`document.querySelector('h1').innerText`)
  visit.home = Date.now() - pressed
  if (visit.ended === 'Home.') {
    await browser.press('See the receipt')
    const asked = Date.now()
    // Not when the page opens, but when the visitor's own browser has checked everything and says so.
    await browser.until(`document.querySelector('h1')?.innerText === 'It all adds up.'`, 120)
    visit.receipt = Date.now() - asked
  }
}

const visits: Visit[] = []
for (let n = 0; n < Number(values.visits); n++) {
  const { name, ...size } = n % 2 ? DESKTOP : PHONE
  const slow = n % 5 === 4
  const look: Look = { ...size, theme: n % 4 < 2 ? 'dark' : 'light', ...(slow ? { slow: SLOW } : {}) }
  const browser = await Browser.open(look)
  const visit: Visit = {
    look: slow ? `${name}, slow line` : name,
    words: 0,
    news: 0,
    ended: 'did not get that far',
    problems: browser.problems,
  }
  try {
    const began = Date.now()
    await browser.go(values.server)
    await browser.until(`document.querySelector('h1')?.getBoundingClientRect().width`, 60)
    visit.words = Date.now() - began
    // The answer to "is it still going?", from the server and not from the page.
    await browser.until(`!/Looking|No signal/.test(document.querySelector('.chip')?.textContent ?? 'Looking')`, 60)
    visit.news = Date.now() - began
    await browser.until(`document.querySelector('.sky:not(.loading)')`, 60)
    // Something asked for before the flight may still be on its way.
    await browser.run('new Promise(done => setTimeout(done, 1500))')
    const flight = await browser.run<{ flew: number; bytes: number } | null>(BEFORE_THE_FLIGHT)
    if (flight) [visit.flew, visit.kb] = [Math.round(flight.flew), Math.round(flight.bytes / 1_000)]
    if (values.look) visit.ended = 'only looked'
    else await sendOne(browser, visit)
  } catch (error) {
    visit.ended = (error as Error).message
  }
  visits.push(visit)
  const s = (ms?: number) => (ms === undefined ? '-' : `${(ms / 1_000).toFixed(1)} s`)
  console.log(
    `${String(n + 1).padStart(2)}  ${visit.look.padEnd(18)} words ${s(visit.words)}, news ${s(visit.news)}, flew ${s(visit.flew)} after ${visit.kb ?? '-'} KB, answered ${s(visit.answered)}, ended ${s(visit.home)}, receipt ${s(visit.receipt)}: ${visit.ended}${visit.problems.length ? `  ! ${visit.problems.join(' | ')}` : ''}`,
  )
  await browser.close()
}

const at = (all: number[], share: number) => all.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(share * all.length) - 1)]!
const spread = (pick: (v: Visit) => number | undefined, some = visits) => {
  const all = some.map(pick).filter(n => n !== undefined)
  return all.length
    ? {
        measured: all.length,
        'half within (s)': +(at(all, 0.5) / 1_000).toFixed(1),
        '95% within (s)': +(at(all, 0.95) / 1_000).toFixed(1),
        'worst (s)': +(at(all, 1) / 1_000).toFixed(1),
      }
    : { measured: 0 }
}
const [usual, slow] = [visits.filter(v => !v.look.includes('slow')), visits.filter(v => v.look.includes('slow'))]
const table = {
  'first words': spread(v => v.words, usual),
  'live news': spread(v => v.news, usual),
  'first flight': spread(v => v.flew, usual),
  'first words, slow line': spread(v => v.words, slow),
  'live news, slow line': spread(v => v.news, slow),
  'first flight, slow line': spread(v => v.flew, slow),
  'answer to "Send it"': spread(v => v.answered),
  'sent to home': spread(v => (v.ended === 'Home.' ? v.home : undefined)),
  receipt: spread(v => v.receipt),
}
console.table(table)
const home = visits.filter(v => v.ended === 'Home.' && v.receipt !== undefined).length
const done = values.look ? visits.filter(v => v.ended === 'only looked').length : home
const heaviest = Math.max(...visits.map(v => v.kb ?? 0))
console.log(
  heaviest ? `Before the first flight, at most ${heaviest} KB of ${MOST_KB} were fetched.` : 'No browser here could draw the sky.',
)
if (!values.look) console.log(`${home} of ${visits.length} visitors saw their dollar come home and opened its receipt.`)
if (values.out)
  await writeFile(
    values.out,
    JSON.stringify(
      { at: new Date().toISOString(), complete: home, of: visits.length, heaviestKb: heaviest, summary: table, visits },
      null,
      2,
    ) + '\n',
  )
process.exitCode = done === visits.length && heaviest <= MOST_KB ? 0 : 1
