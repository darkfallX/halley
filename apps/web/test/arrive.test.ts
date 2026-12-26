import { expect, it } from 'vitest'
import { startAt } from '../src/lib/arrive.ts'

it('starts another page at its top', () => {
  expect(startAt('fly', '', 700, 'navigate')).toBe('top')
  expect(startAt('fly', '#break', 700, 'navigate')).toBeNull()
})
it('never moves somebody who is already reading the first page', () => {
  expect(startAt(null, '', 700, 'navigate')).toBeNull()
  expect(startAt(null, '#break', 700, 'navigate')).toBeNull()
})
it('makes up for a jump to a scene that the browser has not done yet', () => {
  expect(startAt(null, '#break', 0, 'navigate')).toBe('scene')
  expect(startAt(null, '', 0, 'navigate')).toBeNull()
})
it('leaves someone who comes back where they were', () => {
  for (const arrived of ['reload', 'back_forward']) expect(startAt(null, '#break', 0, arrived)).toBeNull()
})
