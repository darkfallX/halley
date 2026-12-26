import { afterEach, expect, it, vi } from 'vitest'
import { playHistory } from '../src/history.ts'

afterEach(() => void vi.restoreAllMocks())
const printed = async (delay?: string) => {
  const lines: string[] = []
  vi.spyOn(console, 'log').mockImplementation(line => void lines.push(String(line)))
  await playHistory('december', { delay })
  return lines.join('\n')
}

it('says what the December record cannot show, as plainly as what it shows', async () => {
  const text = await printed()
  expect(text).toContain('The second would have started by 12:44:24, 2 min 41 s before the second pool.')
  expect(text).toContain('could have raised a false alarm for 2 of them')
  expect(text).toContain("It could have reduced the loss, but only if the pools' owner had listened and acted.")
  // The ledgers show the switch, but we did not check who used it.
  expect(text).toContain('Swaps were switched off on 51 pools from 13:21:55 to 13:22:15.')
})
it('does not claim to have helped when the news came too late', async () => {
  const text = await printed('300')
  expect(text).toContain('a watch like ours could not have reduced the loss')
  expect(text).not.toContain('It could have reduced the loss')
})
