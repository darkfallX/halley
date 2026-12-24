/**
 * Visits as a person who knows nothing: a new browser each time, nothing remembered, the front page first, then a
 * dollar of their own, sent and followed home. Half on a phone, half on a desktop, and some on a slow line.
 * Needs a running server and Chrome or Edge.
 * Run: pnpm check:visits [--server http://127.0.0.1:8787] [--visits 20] [--out docs/visits.json]
 */
import { writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { Browser, type Look } from './browser.ts'

const { values } = parseArgs({
  options: {
    server: { type: 'string', default: 'http://127.0.0.1:8787' },
    visits: { type: 'string', default: '20' },
    out: { type: 'string' },
  },
})
const PHONE = { name: 'phone', width: 375, height: 812 }
const DESKTOP = { name: 'desktop', width: 1440, height: 900 }
/** About what a busy mobile network gives: 1.6 megabits a second, and 150 ms for every question. */
const SLOW = { speed: 200_000, delay: 150 }

type Visit = {
  look: string
  words: number
  news: number
  answered?: number
  home?: number
  receipt?: number
  ended: string
  problems: string[]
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
  } catch (error) {
    visit.ended = (error as Error).message
  }
  visits.push(visit)
  const s = (ms?: number) => (ms === undefined ? '-' : `${(ms / 1_000).toFixed(1)} s`)
  console.log(
    `${String(n + 1).padStart(2)}  ${visit.look.padEnd(18)} words ${s(visit.words)}, news ${s(visit.news)}, answered ${s(visit.answered)}, ended ${s(visit.home)}, receipt ${s(visit.receipt)}: ${visit.ended}${visit.problems.length ? `  ! ${visit.problems.join(' | ')}` : ''}`,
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
  'first words, slow line': spread(v => v.words, slow),
  'live news, slow line': spread(v => v.news, slow),
  'answer to "Send it"': spread(v => v.answered),
  'sent to home': spread(v => (v.ended === 'Home.' ? v.home : undefined)),
  receipt: spread(v => v.receipt),
}
console.table(table)
const home = visits.filter(v => v.ended === 'Home.' && v.receipt !== undefined).length
console.log(`${home} of ${visits.length} visitors saw their dollar come home and opened its receipt.`)
if (values.out)
  await writeFile(
    values.out,
    JSON.stringify({ at: new Date().toISOString(), complete: home, of: visits.length, summary: table, visits }, null, 2) + '\n',
  )
process.exitCode = home === visits.length ? 0 : 1
