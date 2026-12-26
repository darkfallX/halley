import { renderToStaticMarkup } from 'react-dom/server'
import { StaticRouter } from 'react-router'
import { PITCH, PROMISE } from './words.ts'

// Only the build runs this, where there is no page yet. The colours need something to be written on.
Object.assign(globalThis, { document: { documentElement: { dataset: {} }, querySelector: () => null } })
const { App, TITLE } = await import('./App.tsx')
Reflect.deleteProperty(globalThis, 'document')

const safe = (text: string) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

/**
 * Writes the front page into the empty page, so that its words are there with the first answer, before the program that moves it.
 * It is the same page from the same words, so nothing has to be kept in step by hand. The server takes it out for every other page.
 */
export function withFirstWords(html: string): string {
  const words = safe(`${PITCH} ${PROMISE}`)
  const page = renderToStaticMarkup(
    <StaticRouter location="/">
      <App />
    </StaticRouter>,
  )
  // React puts a stand-in where a part of the page failed, and goes on. That must not go online.
  if (!page.includes(safe(PITCH))) throw new Error('the front page could not be written into the page')
  return html
    .replace(/<title>[^<]*/, () => `<title>${safe(TITLE)}`)
    .replace(/(<meta (?:name|property)="(?:og:)?description" content=")[^"]*/g, (_all, start: string) => start + words)
    .replace(/(<main class="plain">\s*<h1>)[^<]*/, (_all, start: string) => start + words)
    .replace('<div id="root"></div>', () => `<div id="root"><!--first--><div class="first">${page}</div><!--/first--></div>`)
}
