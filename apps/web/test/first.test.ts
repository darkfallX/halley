import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { withFirstWords } from '../src/first.tsx'
import { PITCH, PLAINLY, PROMISE, PROOF } from '../src/words.ts'

const html = withFirstWords(readFileSync(new URL('../index.html', import.meta.url), 'utf8'))
const plain = (text: string) =>
  text
    .replace(/<[^>]+>/g, '\n')
    .replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
const block = /<!--first-->(.*)<!--\/first-->/s.exec(html)?.[1] ?? ''

describe('the first words, written into the page', () => {
  it('are the words of the front page, every one of them', () => {
    const said = plain(block)
    for (const words of [PITCH, PROMISE, PLAINLY, ...PROOF.flatMap(p => [p.number, p.means, p.say])]) expect(said).toContain(words)
    expect(block.match(/<h1>(.*?)<\/h1>/)?.[1]).toBe(PITCH)
  })
  it('do not claim to know where the dollar is', () => {
    expect(plain(/<a class="last".*?<\/a>/.exec(block)![0])).toContain('Looking')
  })
  it('stand inside the element that the program takes over', () => {
    expect(html).toMatch(/<div id="root"><!--first--><div class="first">.*<\/div><!--\/first--><\/div>\s*<noscript>/s)
  })
  it('are also what a tab and a link preview say, and what someone without JavaScript reads', () => {
    const words = `${PITCH} ${PROMISE}`
    expect(plain(/<meta name="description" content="([^"]*)/.exec(html)![1]!)).toBe(words)
    expect(plain(/<meta property="og:description" content="([^"]*)/.exec(html)![1]!)).toBe(words)
    expect(plain(/<title>([^<]*)/.exec(html)![1]!)).toBe(`Halley: ${PITCH.replace(/\.$/, '')}`)
    expect(plain(/<main class="plain">\s*<h1>([^<]*)/.exec(html)![1]!)).toBe(words)
  })
  it('bring no script of their own, because our rules for the page forbid that', () => {
    expect(block).not.toMatch(/<script|\son\w+=|javascript:/i)
  })
})
