import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { withFirstWords } from '../src/first.tsx'
import { ABOUT, BEFORE, CARDS, EXAM, HEADLINE, LEAD, PITCH, PROMISE, PROOF } from '../src/words.ts'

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
    for (const words of [HEADLINE, LEAD, PITCH, PROMISE, ...Object.values(PROOF), ...BEFORE.flatMap(b => [b.at, b.what])])
      expect(said).toContain(words)
    expect(said.replace(/\s+/g, ' ')).toContain(
      `Right ${EXAM.right} Wrong ${EXAM.wrong} Never finished ${EXAM.open} ${EXAM.of} sealed trials`,
    )
    expect(block.match(/<h1>(.*?)<\/h1>/)?.[1]).toBe(HEADLINE)
  })
  it("say of every swap in the hand that it is somebody else's, and show no account", () => {
    expect(plain(block).match(/Somebody’s real swap/g)).toHaveLength(CARDS.length)
    expect(block).not.toMatch(/G[A-Z2-7]{55}/)
  })
  it('do not claim to know where the dollar is', () => {
    expect(plain(/<a class="last".*?<\/a>/.exec(block)![0])).toContain('Looking')
  })
  it('stand inside the element that the program takes over', () => {
    expect(html).toMatch(/<div id="root"><!--first--><div class="first">.*<\/div><!--\/first--><\/div>\s*<noscript>/s)
  })
  it('are also what a tab and a link preview say, and what someone without JavaScript reads', () => {
    expect(plain(/<meta name="description" content="([^"]*)/.exec(html)![1]!)).toBe(ABOUT)
    expect(plain(/<meta property="og:description" content="([^"]*)/.exec(html)![1]!)).toBe(ABOUT)
    expect(plain(/<title>([^<]*)/.exec(html)![1]!)).toBe(`Halley: ${HEADLINE.replace(/\.$/, '')}`)
    expect(plain(/<main class="plain">\s*<h1>([^<]*)/.exec(html)![1]!)).toBe(ABOUT)
  })
  it('bring no script of their own, because our rules for the page forbid that', () => {
    expect(block).not.toMatch(/<script|\son\w+=|javascript:/i)
  })
})
