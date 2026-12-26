import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { bareSettings, COPY, HOME, rustSettings } from './copy.ts'
import { findInRust } from './find-rs.ts'
import { type Found, type Mark, type Mistake, number, plant, type Result } from './plant.ts'

const LIMIT_SECONDS = 120
/** One contract file with everything planted in it. */
export type RustFile = { file: string; code: string; found: Found[]; mistakes: Mistake[] }
type Test = { program: string; name: string }

export function readRust(file: string, first: number): RustFile {
  const code = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  const found = findInRust(code)
  return { file, code, found, mistakes: number('contracts', file, code, found, first) }
}

/** The switch: a small library that every contract in the copy uses. */
const SWITCH = `//! Which of the planted mistakes is on. Only in the throw-away copy.
use std::{collections::HashSet, fs::OpenOptions, io::Write, sync::{Mutex, OnceLock}};

static WANTED: OnceLock<u32> = OnceLock::new();
static SEEN: Mutex<Option<HashSet<(String, u32)>>> = Mutex::new(None);

pub fn on(number: u32) -> bool {
    let wanted = *WANTED.get_or_init(|| std::env::var("PLANTED").ok().and_then(|n| n.parse().ok()).unwrap_or(0));
    if wanted == 0 {
        note(number);
    }
    wanted == number
}

/// In the clean run, writes down which test comes past which place.
fn note(number: u32) {
    let Ok(file) = std::env::var("PLANTED_REACH") else { return };
    let test = std::thread::current().name().unwrap_or("").to_string();
    let mut seen = SEEN.lock().unwrap();
    if seen.get_or_insert_with(HashSet::new).insert((test.clone(), number)) {
        let mut file = OpenOptions::new().create(true).append(true).open(file).unwrap();
        file.write_all(format!("{number} {test}\\n").as_bytes()).unwrap();
    }
}
`
/** Our tests spend nearly all their time in Stellar's own library, so that is worth building well once. */
const FASTER = '\n[profile.dev.package."*"]\nopt-level = 1\n'

/** What a program answers (`out`) and what it says beside it (`err`) stay apart, or one could land in the middle of the other. */
export function start(command: string, args: string[], cwd: string, more: Record<string, string>, seconds = 3_600) {
  return new Promise<{ code: number | null; out: string; err: string; late: boolean }>(done => {
    const child = spawn(command, args, { cwd, env: bareSettings({ ...rustSettings(), ...more }) })
    let [out, err, late] = ['', '', false]
    const timer = setTimeout(() => {
      late = true
      child.kill('SIGKILL')
    }, seconds * 1_000)
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (err += d))
    child.on('error', e => (err += e.message))
    child.on('close', code => {
      clearTimeout(timer)
      done({ code, out, err, late })
    })
  })
}

/** Writes the contracts with all their mistakes into the copy, except those that Rust did not accept. */
function write(files: RustFile[], refused: Set<number>) {
  const marks = new Map<string, Mark[]>()
  for (const { file, code, found, mistakes } of files) {
    const kept = found.map((f, i) => (refused.has(mistakes[i]!.number) ? { ...f, edits: [] } : f))
    const planted = plant(code, kept, mistakes[0]?.number ?? 1, {
      value: (n, to, original) => `(if planted::on(${n}) { ${to} } else { ${original} })`,
      statement: (n, original) => `if !planted::on(${n}) { ${original} }`,
    })
    const at = `${COPY}/${file}`
    // An unchanged file is not written again, or everything that uses it would be built again.
    if (readFileSync(at, 'utf8') !== planted.text) writeFileSync(at, planted.text)
    marks.set(file, planted.marks)
  }
  return marks
}

export type Span = { file_name: string; byte_start: number; byte_end: number; is_primary: boolean; expansion: { span: Span } | null }
type Message = {
  reason: string
  message?: { level: string; rendered: string; spans: Span[] }
  executable?: string
  profile?: { test: boolean }
}

/** Builds, takes out what Rust does not accept, and builds again, until all that is left works in one program. */
async function build(files: RustFile[], refused: Set<number>): Promise<string[]> {
  for (let round = 1; ; round++) {
    const marks = write(files, refused)
    const args = ['build', '--offline', '--workspace', '--tests', '--keep-going', '--message-format=json']
    const { code, out, err } = await start('cargo', args, COPY, {})
    const messages = out.split('\n').flatMap(l => (l.startsWith('{') ? [JSON.parse(l) as Message] : []))
    if (code === 0) return messages.flatMap(m => (m.executable && m.profile?.test ? [m.executable] : []))
    const before = refused.size
    const unknown: string[] = []
    for (const { message } of messages.filter(m => m.message?.level === 'error')) {
      const guilty = message!.spans.flatMap(s => blame(s, marks))
      for (const n of guilty) refused.add(n)
      if (!guilty.length && message!.spans.length) unknown.push(message!.rendered)
    }
    console.log(`  build ${round}: Rust does not accept ${refused.size - before} more of them`)
    if (refused.size === before) throw new Error(`the contracts do not build:\n${unknown.join('\n') || err.slice(-3_000)}`)
  }
}

/** The smallest planted place around the text that Rust complains about. */
export function blame(span: Span, marks: Map<string, Mark[]>): number[] {
  if (!span.is_primary) return []
  const file = span.file_name.replaceAll('\\', '/')
  const planted = marks.get(file) ?? []
  const near = planted.filter(m => m.start <= span.byte_start && span.byte_end <= m.end)
  if (near.length) {
    const closest = near.reduce((a, b) => (b.end - b.start < a.end - a.start ? b : a))
    // Nearly always the fault is two things of different types that were swapped, but Rust often points at the words around them.
    const swaps = planted.filter(m => m.kind === 'swapped' && closest.start <= m.start && m.end <= closest.end)
    return swaps.length ? swaps.map(m => m.number) : [closest.number]
  }
  return span.expansion ? blame({ ...span.expansion.span, is_primary: true }, marks) : []
}

const runTests = (tests: Test[], on: number, seconds?: number) => {
  const programs = Map.groupBy(tests, t => t.program)
  return [...programs].map(([program, list]) => () => {
    const names = list.map(t => t.name)
    return start(program, ['--exact', ...names], `${COPY}/contracts/contract-tests`, { PLANTED: String(on) }, seconds)
  })
}

export async function runRust(files: RustFile[], chosen: Set<number>): Promise<Result[]> {
  mkdirSync(`${COPY}/contracts/planted/src`, { recursive: true })
  writeFileSync(`${COPY}/contracts/planted/src/lib.rs`, SWITCH)
  writeFileSync(`${COPY}/contracts/planted/Cargo.toml`, '[package]\nname = "planted"\nversion = "0.0.0"\nedition = "2021"\n')
  writeFileSync(`${COPY}/Cargo.toml`, readFileSync('Cargo.toml', 'utf8') + FASTER)
  for (const contract of new Set(files.map(f => f.file.split('/')[1]!))) {
    const manifest = readFileSync(`contracts/${contract}/Cargo.toml`, 'utf8')
    const uses = manifest.replace('[dependencies]', '[dependencies]\nplanted = { path = "../planted" }').replace('"cdylib", ', '')
    writeFileSync(`${COPY}/contracts/${contract}/Cargo.toml`, uses)
  }
  const refused = new Set<number>()
  console.log('Building the contracts with every mistake in them. The first time this takes several minutes.')
  const programs = await build(files, refused)

  const reach = new Map<number, Test[]>()
  for (const [i, program] of programs.entries()) {
    const notes = `${HOME}/tmp/reach-${i}`
    const { code, out, err } = await start(program, [], `${COPY}/contracts/contract-tests`, { PLANTED_REACH: notes })
    if (code !== 0) throw new Error(`the tests already fail with nothing planted:\n${(out + err).slice(-3_000)}`)
    if (!existsSync(notes)) continue
    for (const line of readFileSync(notes, 'utf8').trim().split('\n')) {
      const [n, name] = line.split(' ') as [string, string]
      reach.set(Number(n), [...(reach.get(Number(n)) ?? []), { program, name }])
    }
  }
  // A test that comes past few places looks closely at them, so it is asked first.
  const passes = new Map<string, number>()
  for (const tests of reach.values()) for (const t of tests) passes.set(t.name, (passes.get(t.name) ?? 0) + 1)
  for (const tests of reach.values()) tests.sort((a, b) => passes.get(a.name)! - passes.get(b.name)!)

  const results: Result[] = []
  const began = Date.now()
  const all = files.flatMap(f => f.mistakes).filter(m => chosen.has(m.number))
  for (const m of all) {
    results.push({
      ...m,
      ...(refused.has(m.number) ? { verdict: 'does not compile' as const } : await tryOne(m.number, reach.get(m.number))),
    })
    if (results.length % 25 === 0 || results.length === all.length)
      console.log(`  ${results.length} of ${all.length} contract mistakes tried, ${Math.round((Date.now() - began) / 1_000)} s`)
  }
  for (const run of runTests([...reach.values()].flat().filter(once()), 0))
    if ((await run()).code !== 0) throw new Error('the tests fail with nothing planted, now that all mistakes were tried')
  return results
}
const once = () => {
  const seen = new Set<string>()
  return (t: Test) => !seen.has(t.program + t.name) && !!seen.add(t.program + t.name)
}

async function tryOne(n: number, tests: Test[] | undefined): Promise<Pick<Result, 'verdict' | 'by'>> {
  if (!tests) return { verdict: 'not reached' }
  for (const run of [...runTests(tests.slice(0, 4), n, LIMIT_SECONDS), ...runTests(tests.slice(4), n, LIMIT_SECONDS)]) {
    const { code, out, late } = await run()
    if (late) return { verdict: 'never ended' }
    // Without the name of a test, the program itself came to an end, for example because it used up its memory.
    if (code !== 0) return { verdict: 'caught', by: /^test (\S+).*\.\.\. FAILED$/m.exec(out)?.[1] ?? 'the test program broke off' }
  }
  return { verdict: 'missed' }
}
