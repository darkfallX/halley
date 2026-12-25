import { type ParseArgsConfig, parseArgs } from 'node:util'

/** Reads the options somebody typed. A mistake gets one plain sentence, not a page of program text. */
export function typed<T extends ParseArgsConfig>(config: T) {
  try {
    return parseArgs(config)
  } catch (error) {
    const [what] = (error as Error).message.split(/\.(?:\s|$)/)
    console.error(`${what}. \`docs/commands.md\` lists every command and its options.`)
    process.exit(2)
  }
}
