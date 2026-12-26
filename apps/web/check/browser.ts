import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PLACES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]
const wait = (ms: number) => new Promise(done => setTimeout(done, ms))

/** The first words are in the page before its program is. From here on, buttons and links do something. */
export const STARTED = `document.querySelector('h1') && !document.querySelector('#root > .first')`

/** `calm` asks for less motion, as a visitor's own settings can. `speed` is in bytes a second, with `delay` in milliseconds. */
export type Look = { width: number; height: number; theme?: 'dark' | 'light'; calm?: boolean; slow?: { speed: number; delay: number } }

/** A new browser with nothing remembered, like a first visit. It uses the Chrome or Edge that is already on this computer. */
export class Browser {
  readonly #program: ChildProcess
  readonly #folder: string
  readonly #socket: WebSocket
  readonly #answers = new Map<number, (m: { result?: unknown; error?: { message: string } }) => void>()
  #asked = 0
  /** Everything the page complained about. */
  readonly problems: string[] = []

  private constructor(program: ChildProcess, folder: string, socket: WebSocket) {
    this.#program = program
    this.#folder = folder
    this.#socket = socket
    // A browser that is gone will not answer any more.
    socket.onclose = () => this.#answers.forEach(answer => answer({ error: { message: 'the browser has closed' } }))
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(String(data))
      if (m.id) this.#answers.get(m.id)?.(m)
      else if (m.method === 'Runtime.exceptionThrown')
        this.problems.push(m.params.exceptionDetails.exception?.description?.split('\n')[0] ?? m.params.exceptionDetails.text)
      else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error')
        this.problems.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`)
    }
  }

  static async open(look: Look): Promise<Browser> {
    const chrome = PLACES.find(p => p && existsSync(p))
    if (!chrome) throw new Error('no Chrome or Edge was found. Set CHROME to where it is')
    const folder = mkdtempSync(join(tmpdir(), 'halley-browser-'))
    const program = spawn(
      chrome,
      [
        '--headless=new',
        '--remote-debugging-port=0',
        `--user-data-dir=${folder}`,
        '--no-first-run',
        '--no-default-browser-check',
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    )
    const port = await new Promise<string>((done, fail) => {
      program.once('error', fail)
      program.once('exit', () => fail(new Error('the browser closed at once')))
      program.stderr!.on('data', chunk => {
        const found = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(String(chunk))
        if (found) done(found[1]!)
      })
    })
    const tabs = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[]
    const socket = new WebSocket(tabs.find(t => t.type === 'page')!.webSocketDebuggerUrl)
    await new Promise(done => (socket.onopen = done))
    const browser = new Browser(program, folder, socket)
    for (const part of ['Page', 'Runtime', 'Log', 'Network']) await browser.send(`${part}.enable`)
    await browser.send('Emulation.setDeviceMetricsOverride', {
      width: look.width,
      height: look.height,
      deviceScaleFactor: 1,
      mobile: look.width < 700,
    })
    await browser.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: look.calm ? 'reduce' : 'no-preference' }],
    })
    if (look.slow)
      await browser.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: look.slow.delay,
        downloadThroughput: look.slow.speed,
        uploadThroughput: look.slow.speed / 2,
      })
    if (look.theme)
      await browser.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `try { localStorage.setItem('halley-theme', '${look.theme}') } catch {}`,
      })
    return browser
  }

  send<T = unknown>(method: string, params: object = {}): Promise<T> {
    return new Promise((done, fail) => {
      const id = ++this.#asked
      this.#answers.set(id, m => {
        this.#answers.delete(id)
        if (m.error) fail(new Error(`${method}: ${m.error.message}`))
        else done(m.result as T)
      })
      if (this.#socket.readyState !== WebSocket.OPEN) return fail(new Error(`${method}: the browser has closed`))
      this.#socket.send(JSON.stringify({ id, method, params }))
    })
  }
  async run<T>(expression: string): Promise<T> {
    const answer = await this.send<{ result: { value: T }; exceptionDetails?: { text: string; exception?: { description: string } } }>(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
    )
    if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text)
    return answer.result.value
  }
  go = (url: string) => this.send('Page.navigate', { url })

  /** Milliseconds until the expression is true. Throws if it takes too long. */
  async until(expression: string, seconds: number): Promise<number> {
    const began = Date.now()
    // A page that is just being replaced cannot answer yet.
    while (!(await this.run<boolean>(`!!(${expression})`).catch(() => false))) {
      if (Date.now() - began > seconds * 1_000) throw new Error(`waited ${seconds} s for: ${expression}`)
      await wait(50)
    }
    return Date.now() - began
  }
  says = (text: string, seconds: number) => this.until(`document.body?.innerText.includes(${JSON.stringify(text)})`, seconds)

  /** Presses a real button at its place on the screen, so something lying over it would be noticed. */
  async press(text: string) {
    const place = await this.run<[number, number] | string>(`(() => {
      const e = [...document.querySelectorAll('button, a, summary')].find(e => e.textContent.trim().startsWith(${JSON.stringify(text)}) && e.getBoundingClientRect().width)
      if (!e) return 'there is no button'
      e.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      const r = e.getBoundingClientRect(), at = [r.x + r.width / 2, r.y + r.height / 2]
      return e.contains(document.elementFromPoint(...at)) ? at : 'something covers the button'
    })()`)
    if (typeof place === 'string') throw new Error(`${place}: ${text}`)
    for (const type of ['mousePressed', 'mouseReleased'])
      await this.send('Input.dispatchMouseEvent', { type, x: place[0], y: place[1], button: 'left', clickCount: 1 })
  }
  async key(key: 'Tab' | 'Enter' | 'Escape' | ' ', shift = false) {
    const code = { Tab: 9, Enter: 13, Escape: 27, ' ': 32 }[key]
    for (const type of ['keyDown', 'keyUp'])
      await this.send('Input.dispatchKeyEvent', {
        type,
        key,
        code: key === ' ' ? 'Space' : key,
        windowsVirtualKeyCode: code,
        modifiers: shift ? 8 : 0,
        ...(type === 'keyDown' && key !== 'Tab' && key !== 'Escape' ? { text: key === 'Enter' ? '\r' : ' ' } : {}),
      })
  }

  async close() {
    const gone = new Promise(done => this.#program.once('exit', done))
    await this.send('Browser.close').catch(() => {})
    await Promise.race([gone, wait(5_000)])
    this.#program.kill()
    // Its helpers can hold on to a file for a moment.
    await wait(300)
    try {
      rmSync(this.#folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch {
      // It is in the computer's own folder for temporary files.
    }
  }
}
