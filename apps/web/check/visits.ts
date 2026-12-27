/**
 * Visits as a person who knows nothing: a new browser each time, nothing remembered, the front page first, then a
 * dollar of their own, sent and followed home. Half on a phone, half on a desktop, and some on a slow line.
 * The front page has to come to life in every visit, and may not cost more than 200 KB. `--look` leaves after that, and sends nothing.
 * Needs a running server and Chrome or Edge.
 * Run: pnpm check:visits [--server http://127.0.0.1:8787] [--visits 20] [--look] [--out docs/visits.json]
 */
import { writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { Browser, type Look, STARTED } from './browser.ts'
import { MOST_KB, waitFault, weightFault } from './judge.ts'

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
/** Everything that was fetched for the page. */
const FETCHED = `[...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')].reduce((sum, f) => sum + f.transferSize, 0)`

type Visit = {
  look: string
  words: number
  news: number
  /** Until its buttons worked, and what the whole page had fetched once it was quiet. */
  ready?: number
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
    await browser.until(STARTED, 60)
    visit.ready = Date.now() - began
    // The answer to "is it still going?", from the server and not from the page.
    await browser.until(`!/Looking|No signal/.test(document.querySelector('.last')?.textContent ?? 'Looking')`, 60)
    visit.news = Date.now() - began
    // Something may still be on its way.
    await browser.run('new Promise(done => setTimeout(done, 1500))')
    visit.kb = Math.round((await browser.run<number>(FETCHED)) / 1_000)
    if (values.look) visit.ended = 'only looked'
    else await sendOne(browser, visit)
  } catch (error) {
    visit.ended = (error as Error).message
  }
  visits.push(visit)
  const s = (ms?: number) => (ms === undefined ? '-' : `${(ms / 1_000).toFixed(1)} s`)
  console.log(
    `${String(n + 1).padStart(2)}  ${visit.look.padEnd(18)} words ${s(visit.words)}, ready ${s(visit.ready)}, news ${s(visit.news)}, ${visit.kb ?? '-'} KB, answered ${s(visit.answered)}, ended ${s(visit.home)}, receipt ${s(visit.receipt)}: ${visit.ended}${visit.problems.length ? `  ! ${visit.problems.join(' | ')}` : ''}`,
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
  'buttons work': spread(v => v.ready, usual),
  'first words, slow line': spread(v => v.words, slow),
  'live news, slow line': spread(v => v.news, slow),
  'buttons work, slow line': spread(v => v.ready, slow),
  'answer to "Send it"': spread(v => v.answered),
  'sent to home': spread(v => (v.ended === 'Home.' ? v.home : undefined)),
  receipt: spread(v => v.receipt),
}
console.table(table)
const home = visits.filter(v => v.ended === 'Home.' && v.receipt !== undefined).length
const done = values.look ? visits.filter(v => v.ended === 'only looked').length : home
const heaviest = Math.max(...visits.map(v => v.kb ?? 0))
const fault = weightFault(visits) ?? waitFault(visits)
console.log(fault ?? `The front page fetched at most ${heaviest} KB, of ${MOST_KB} allowed.`)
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
process.exitCode = done === visits.length && !fault ? 0 : 1
