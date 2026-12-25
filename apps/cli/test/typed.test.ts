import { afterEach, expect, it, vi } from 'vitest'
import { typed } from '../src/typed.ts'

afterEach(() => vi.restoreAllMocks())

it('answers a mistyped option with one plain sentence', () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  const left = vi.spyOn(process, 'exit').mockImplementation(code => {
    throw new Error(`left with ${code}`)
  })
  const options = { server: { type: 'string' }, amount: { type: 'string' } } as const
  const ask = (...args: string[]) => typed({ args, allowPositionals: true, options })
  expect(ask('run', '--amount', '5')).toMatchObject({ positionals: ['run'], values: { amount: '5' } })
  expect(left).not.toHaveBeenCalled()

  const wrong: [string[], string][] = [
    [['run', '--sever', 'x'], "Unknown option '--sever'."],
    [['run', '--amount'], "Option '--amount <value>' argument missing."],
    [['run', '--server', '--amount', '5'], "Option '--server' argument is ambiguous."],
  ]
  for (const [args, sentence] of wrong) {
    expect(() => ask(...args)).toThrow('left with 2')
    expect(said.mock.lastCall).toEqual([`${sentence} \`docs/commands.md\` lists every command and its options.`])
  }
})
