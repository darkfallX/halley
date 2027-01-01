/**
 * Everything we claim, checked by one command, from a fresh copy. Each line of the table names what must be true and
 * shows whether the checks behind it passed just now. Needs no server, key or account.
 * Run: pnpm check [--out docs/checks.md] [--quick]     (--quick leaves out what needs the internet)
 */
import { spawn } from 'node:child_process'
import { readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { typed } from './typed.ts'

const { values } = typed({ options: { out: { type: 'string' }, quick: { type: 'boolean' } } })
type Result = 'passed' | 'FAILED' | 'not run' | 'cannot tell'
type Stage = { name: string; result: Result; detail: string; seconds: number }
const stages: Stage[] = []

/** `null` means that the program is not on this computer. */
const run = (command: string, args: string[]) =>
  new Promise<{ code: number | null; out: string }>(done => {
    // Windows starts pnpm through a script, which needs a shell. Nothing in these commands comes from outside.
    const child = spawn([command, ...args].join(' '), { shell: true, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } })
    let out = ''
    child.stdout.on('data', chunk => (out += chunk))
    child.stderr.on('data', chunk => (out += chunk))
    child.on('close', code => done({ code, out }))
  })
async function stage(name: string, work: () => Promise<{ result: Result; detail: string }>) {
  const began = Date.now()
  process.stdout.write(`${name} ... `)
  const { result, detail } = await work().catch((error: Error) => ({ result: 'FAILED' as const, detail: error.message }))
  stages.push({ name, result, detail, seconds: Math.round((Date.now() - began) / 1_000) })
  console.log(`${result}. ${detail}`)
}

const commit = (await run('git', ['rev-parse', '--short', 'HEAD'])).out.trim()
const changed = !!(await run('git', ['status', '--porcelain'])).out.trim()
const tests = new Map<string, boolean>()
await stage('Types', async () => {
  const { code, out } = await run('pnpm', ['-s', 'typecheck'])
  return { result: code ? 'FAILED' : 'passed', detail: code ? out.slice(0, 500) : 'No errors in strict mode' }
})
await stage('Tests', async () => {
  const file = `node_modules/.halley-tests-${process.pid}.json`
  const { code } = await run('pnpm', ['exec', 'vitest', 'run', '--reporter=json', `--outputFile=${file}`])
  const { testResults } = JSON.parse(await readFile(file, 'utf8')) as {
    testResults: { name: string; assertionResults: { fullName: string; status: string }[] }[]
  }
  await rm(file)
  for (const t of testResults)
    for (const a of t.assertionResults) tests.set(`${t.name.replaceAll('\\', '/')} ${a.fullName}`, a.status === 'passed')
  const names = (status: (is: string) => boolean) =>
    testResults.flatMap(t => t.assertionResults.filter(a => status(a.status)).map(a => `${t.name.split(/[\\/]/).at(-1)} ${a.fullName}`))
  const [bad, left] = [names(is => is === 'failed'), names(is => is !== 'failed' && is !== 'passed')]
  return {
    result: code ? 'FAILED' : 'passed',
    detail: [
      `${tests.size - bad.length - left.length} of ${tests.size - left.length}`,
      bad.length && `Not these: ${bad.join('; ')}`,
      left.length && `${left.length} more only on another kind of computer: ${left.join('; ')}`,
    ]
      .filter(Boolean)
      .join('. '),
  }
})
await stage('Contract tests', async () => {
  if ((await run('cargo', ['--version'])).code) return { result: 'not run', detail: 'Needs Rust, which is not on this computer' }
  const { code, out } = await run('cargo', ['test', '--workspace'])
  let good = 0
  // Cargo appends this label when a test expects the contract to panic.
  for (const [, name, how] of out.matchAll(/^test (\S+)(?: - should panic)? \.\.\. (ok|FAILED)$/gm)) {
    tests.set(`contracts ${name}`, how === 'ok')
    if (how === 'ok') good++
  }
  return { result: code ? 'FAILED' : 'passed', detail: code ? out.slice(-500) : `${good} passed` }
})
await stage('Keys and passwords in the history', async () => {
  const { code, out } = await run('pnpm', ['-s', 'check:secrets'])
  return { result: code ? 'FAILED' : 'passed', detail: out.trim().split('\n').at(-1)! }
})
await stage('Known flaws in the libraries', async () => {
  if (values.quick) return { result: 'not run', detail: 'Left out by --quick' }
  const { code, out } = await run('pnpm', ['audit'])
  return { result: code ? 'FAILED' : 'passed', detail: out.trim().split('\n').at(-1)! }
})
await stage('Every receipt in this copy, against public records (a few minutes)', async () => {
  if (values.quick) return { result: 'not run', detail: 'Left out by --quick' }
  const inside = async (place: string) =>
    (await readdir(`evidence/${place}`, { withFileTypes: true }))
      .filter(e => e.isDirectory())
      .map(e => `evidence/${place ? `${place}/` : ''}${e.name}`)
  const laps = (await inside('')).filter(f => /[0-9a-f-]{36}$/.test(f)).map(f => ['verify', f])
  const others = (
    await Promise.all(
      [
        ['experiments', 'experiment verify'],
        ['plans', 'experiment verify'],
        ['journeys', 'journey verify'],
        ['orbits', 'full verify'],
      ].map(async ([place, how]) => (await inside(place!)).map(f => [how!, f])),
    )
  ).flat()
  const realMoney = (await readdir('evidence/real-money')).map(f => ['mainnet verify', `evidence/real-money/${f}`])
  const waiting = [...laps, ...others, ...realMoney]
  const [all, bad, silent] = [waiting.length, [] as string[], [] as string[]]
  // Two at a time, so that the public servers are asked politely.
  await Promise.all(
    [0, 1].map(async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const { code } = await run('pnpm', ['-s', 'orbit', ...next[0]!.split(' '), '--bundle', next[1]!])
        if (code === 3) silent.push(next[1]!)
        else if (code) bad.push(next[1]!)
        else process.stdout.write('.')
      }
    }),
  )
  return {
    result: bad.length ? 'FAILED' : silent.length ? 'cannot tell' : 'passed',
    detail: [
      `${all - bad.length - silent.length} of ${all} check out`,
      bad.length && `These do not: ${bad.join(', ')}`,
      silent.length && `Stellar's public servers gave no answer about these, so try again later: ${silent.join(', ')}`,
    ]
      .filter(Boolean)
      .join('. '),
  }
})

await stage('Original and public contract addresses on Stellar testnet', async () => {
  if (values.quick) return { result: 'not run', detail: 'Left out by --quick' }
  const { code, out } = await run('pnpm', ['-s', 'testnet:verify'])
  const result = code === 0 ? 'passed' : code === 3 ? 'cannot tell' : 'FAILED'
  return {
    result,
    detail: result === 'passed' ? `${out.match(/on the test network runs/g)?.length} deployed contracts matched` : out.slice(-450),
  }
})

await stage('Our answers about secret breaks, against Stellar alone', async () => {
  if (values.quick) return { result: 'not run', detail: 'Left out by --quick' }
  const details: string[] = []
  for (const file of ['every-break', 'pool-c']) {
    const { code, out } = await run('node', ['exam.mjs', '--recheck', `evidence/exam/${file}.json`])
    details.push(`${file}: ${out.trim().split('\n').at(-1)}`)
    if (code !== 0) return { result: code === 1 ? 'FAILED' : 'cannot tell', detail: details.join(' ') }
  }
  return { result: 'passed', detail: details.join(' ') }
})

/** What must be true, and the tests that show it. Each piece of text must match at least one test, or the line fails. */
const CLAIMS: [string, string[]][] = [
  [
    'The real loss of 24 December has the numbers from Stellar, and the run with test money paid the same to the last digit',
    [
      'the real loss has the numbers from Stellar',
      'shows that the better price was really there',
      'finds the real loss among honest swaps',
    ],
  ],
  [
    "Anybody can see what an account's own swaps lost, a loan is never taken for one, and a missing answer is never good news",
    [
      'puts each swap next to its price, and adds up what was lost',
      'sees a swap in a payment that changes the coin',
      'never takes a loan for a bad swap',
      "does not let a swap on Stellar's own exchange set the price it is held against",
      'says that it could not find out, and never that all is well',
      'never sends a secret key, however it was pasted',
    ],
  ],
  [
    'A fair price is the lower of two, and in 9,291 real swaps that catches the same losses and refuses far fewer fair ones',
    [
      'takes the lower of the two prices',
      'uses the price outside alone when nobody traded on Stellar',
      'lets the euros through that are only cheaper on Stellar',
      'catches the same losses in 9,291 real swaps',
      'knows what a coin last fetched on Stellar',
    ],
  ],
  [
    'Our price is on Stellar before the swaps it is marked by, every mark is shown, and none is ever changed',
    [
      'writes its price on Stellar as plain text',
      'is marked by the real swaps: right, wrong and missed',
      'never uses a price that reached Stellar after the swap',
      'writes what Stellar paid beside its price',
      'never changes a mark afterwards',
    ],
  ],
  [
    'A payment gets a fair least before it is signed, nothing else in it changes, and what we cannot read stays as it was',
    [
      'changes nothing in the real swap of 24 December but the least',
      "does the same for a swap on Stellar's own exchange",
      'never lowers a least',
      'changes nothing when it cannot be certain',
      'leaves alone what somebody signed inside',
    ],
  ],
  [
    "Of thirty real swaps run again by today's rule, Stellar cancelled twelve of the fifteen that lost, $39.51 of $40.94, and paid the fifteen that were fair",
    [
      "holds thirty real swaps that Soroswap's own formula pays to the last digit",
      'takes the fair ones with the lowest numbers',
      'asks for what the money was worth before the swap',
      "cancels $39.51 of the $40.94 by today's rule",
      "saw every loss cancelled by Stellar's own price alone",
      'was cancelled because too little would arrive, and for no other reason',
    ],
  ],
  [
    'Of eleven real swaps from dollars to euros run again, Stellar cancelled the one that lost and paid the ten that were fair, and our price was there before that loss',
    [
      "holds eleven swaps from dollars to euros that Soroswap's own formula pays to the last digit",
      'cancels the one that lost, and pays the ten fair ones',
      'had its price on Stellar before the one that lost',
      'counts 120 losses of ten accounts by where they were sent',
    ],
  ],
  [
    'Six amounts that our price said no to would all have brought a fair price soon after, 14.57 euros more together',
    [
      'finds a larger payment after each refused swap, at a price that Halley says yes to',
      'adds up what the six would have got more, and how long it took',
    ],
  ],
  [
    'The browser add-on raises the least of a swap on its way to the wallet, leaves everything else alone, and tells nobody',
    [
      'gets a fair minimum, and nothing else in the message changes',
      'when the price never comes',
      'a payment that somebody signed',
      'may only do what it needs: remember its switch, and ask for one price',
      'talks to nobody but Halley, and only its worker does',
      'the swaps on the add-on page are the ones on Stellar, with the minimum that they say',
      "reads what Aquarius's own site sends, also when its pools share their code",
    ],
  ],
  [
    'An honest swap is never called a loss, and a week is vouched for only once every price was read',
    [
      'never calls an honest swap a loss because the price was just moving',
      'never judges one step of a longer trade',
      'gives no verdict without three prices close by',
      'never says that nobody lost anything while the prices are still missing',
      'stops vouching for it once it is old',
    ],
  ],
  ['A saved exam pauses during an outage and keeps the unfinished round', ['pauses a saved list on an outage']],
  [
    'A payout comparison includes only quotes we received',
    ['compares only returned quotes', 'lets an answer stand only for its own question'],
  ],
  [
    'The verifier checks all the public contracts that our guides list',
    ['checks every public address in our guides alongside the original deployment'],
  ],
  [
    'A saved test shows the direct payment and the guard with the same minimum',
    ['ties the recorded test to its two payments', 'rejects a different minimum for the recorded payment'],
  ],
  ['An incomplete comparison never turns into a claim about every route', ['keeps a missing quote separate from an available one']],
  [
    'A new copy makes its own test pools, can be stopped half way, and starts from an empty database',
    ['makes everything once', 'goes on from where it stopped', 'still making its own test pools', 'does not invent numbers'],
  ],
  [
    'If Stellar wipes its test network, a copy notices, keeps the old records and starts again',
    ['puts our code back after Stellar', 'knows a wiped network'],
  ],
  [
    'Amounts are exact to the last digit, and rounding is always against us',
    [
      'matches every value in the fixed test case',
      'refuses anything that is not an exact amount',
      'survives being written down',
      'rounds a loss against us',
      'matches_every_value',
    ],
  ],
  [
    'No trade can take value out of a pool, whatever the numbers',
    ['never worth less after a trade', 'there and back never makes money', 'cutting a trade in two', 'a_pool_never_gives_away_value'],
  ],
  [
    'The largest safe amount is the real edge: it passes, and one unit more does not',
    ['finds the exact edge', 'the limit we report is the real one', 'never calls a sampled answer exact'],
  ],
  [
    'A trip takes every stop in order, and never repeats a trade in the same direction',
    [
      'never repeats a trade in the same direction',
      'names the place where the money would be lost',
      'stops a trip whose small losses add up',
    ],
  ],
  [
    'A dollar goes out, comes home, and the trade that is too large is refused for being too large',
    [
      'is refused the trade that is too large',
      'as refused only when size was the reason',
      'a_dollar_loses_exactly',
      'ten_thousand_fails_on_the_shallow_pool',
    ],
  ],
  [
    'After a crash nothing is paid twice, and nothing is forgotten',
    [
      'asks again when a server takes the question',
      'never opens a second transaction',
      'remembers an unfinished transaction',
      'waits to hear about an old payment',
      'does not pay again when the late one had landed',
      'blocks a worker whose lease',
    ],
  ],
  [
    'A dollar that is still away when its lap ends or our server stops is brought home, and we say that it came late',
    [
      'brings a dollar home that was away when our server stopped',
      'fetches a dollar that left while we could not look at the balance',
      'fetches a dollar when nobody knew that it had left',
      'never sends a second trade home when the first one landed',
      'sends nothing while the first trade may still land',
      'sends no second trade when our server stops again',
      'writes down whose account it is before any money moves',
      'goes through every dollar that is away',
      'flies with accounts it can make again',
    ],
  ],
  [
    'Anyone can count our dollars from Stellar alone, and a missing one is never left out',
    [
      'counts a dollar as home only when the next trade',
      'counts nothing at all when the server does not tell everything',
      'names every dollar that is missing',
      'never leaves out a dollar that did not come home',
    ],
  ],
  [
    'A server that hangs ends itself, so that it can be started again',
    [
      'ends a server whose laps have stopped coming to an end',
      'really ends a program with a failure',
      'leaves a route that is on hold alone',
      'does nothing after a normal stop, on hold, or while laps end',
    ],
  ],
  [
    'A lap never says that the dollar came home when a single unit is missing, and a stop names the place that broke',
    [
      'one unit is missing only at the very end',
      'names the place that broke the trip',
      'says which place broke when it knows, and blames nobody when it cannot tell',
    ],
  ],
  [
    'The receipt of a trip gets a quantum-safe signature, a contract on Stellar checks it, and it is stamped once',
    [
      'a_signed_receipt_is_stamped_without_any_other_permission',
      'the_first_stamp_stays',
      'nothing_is_stamped_that_was_not_signed_exactly_so',
      'one_signers_stamp_says_nothing_about_another',
      'stamps the receipt of a trip once, with a signature that holds',
      'sends nothing new while nobody can say what became of the last one',
      'finds what a stopped server had sent',
    ],
  ],
  [
    'If one single unit goes missing, no other dollar leaves until a person has looked',
    ['holds every lap when one single unit', 'sends no dollar while the books'],
  ],
  [
    'The guard refuses a bad price, an old price, changed terms, changed code and a used order',
    [
      'prices_must_be_fresh_and_agree',
      'every_changed_term_is_refused',
      'a_venue_whose_code_changed',
      'an_intent_works_once',
      'the_budget_covers_a_window',
      'nothing_moves_without_the_right_signature',
    ],
  ],
  ['If an exchange promises a fair price and pays less, the whole trade is undone', ['quotes_fairly_but_pays_less_is_rolled_back']],
  [
    'The February and August incidents play back from the original ledgers, always the same, and without knowing the future',
    [
      'a fact from the future changes nothing',
      'always gives the same answer',
      'a changed record is refused',
      'our two rules would have refused',
      'nothing warned before the first loss',
    ],
  ],
  [
    'The December replay says what six pools held and how much time was left, and does not claim that our own question would have saved any of them',
    [
      'holds the six losses',
      'the formula gives what every ordinary swap of that hour paid, to the last digit',
      'our own question could not have saved any of the six',
      'news that comes too late does not count as a warning',
      'says how much time was left, and what the pools held and would have paid',
      'sees none of the 45 other pools run dry in that hour, and counts those that were short before it',
      'would have raised two false alarms if it had seen every pool pay before the record begins',
      'says what the December record cannot show, as plainly as what it shows',
      'a record is judged only by rules that were made for it',
    ],
  ],
  [
    'The Failure Lab breaks only what it made, and never passes by accident',
    [
      'breaks only what it made itself',
      'never says "as expected" unless',
      'covers all 12 faults and the real loss',
      'really loses an answer, also inside a server',
      'nothing_with_a_fault_switch_can_exist_off',
    ],
  ],
  [
    'When we lose sight of the real network, we say so, and never call it healthy or broken',
    [
      'switches to a backup',
      'the answer is unknown, not bad',
      'apart from our own lost connection',
      'stops vouching for it once it is old',
      'never settles a price from one source',
      'still knows what EURC is worth when two companies are silent',
      'is blind when its newest looks told it nothing',
      'says that it lost sight after three looks',
      'never "fine" while we see nothing',
      'and says when it cannot tell any more',
    ],
  ],
  [
    'Before a payment, only a fresh "go" is a yes',
    [
      'never takes "wait" or "cannot tell" for a yes',
      'never takes silence for a yes',
      'never takes an answer that makes no sense for a yes',
      'never takes an answer past its time for a yes',
      'never says go to a pool whose code we could not check',
      'never says go to an offer that is too good to be true',
      'says "cannot tell" when a place that might have done gave no answer',
      'says that less may fit only when one coin would really go',
      'does not offer a smaller amount when the only place for it has an open problem',
      'brings the newest prices and every open problem to the question',
      'lets an answer stand only for its own question, and a "go" only while it holds',
    ],
  ],
  [
    'Many questions at once do not make our watch late',
    ['works a burst out a few at a time', 'asks the providers through a small queue of its own'],
  ],
  [
    'Whoever hears our alerts can tell that they are ours',
    [
      'believes nothing that Halley did not sign',
      'turns down an old message, and gives a repeated one only once',
      'says so when an alert ends without getting better',
    ],
  ],
  [
    'An incident on the real network keeps where, why and the look that shows it, also after it is over',
    [
      'keeps where and why a way stopped',
      'keeps the look that began an incident',
      'keeps the looks that an incident points to',
      'gives the reason of an incident with the look that shows it',
      'lists an incident that is still open first',
    ],
  ],
  [
    'On the real network, only a real "no" counts as one, and a way that is too small for an amount is a limit, not an incident',
    [
      'takes only a "no" that a contract itself gave',
      'does not take an answer about another amount',
      'does not believe a "no" for a small amount',
      'gets ten dollars home on 25 December',
      'goes by nothing that code we have not checked says',
      'does not add up looks with a long gap',
      'calls it a limit when a way was always too small',
      'does not call it a limit before it has watched for most of a day',
      'ends nothing while we cannot tell if less still gets home',
      'never takes a frozen way for a small one',
    ],
  ],
  [
    'We notice when Stellar itself stops, and when USDC is not worth a dollar any more',
    ['sees that Stellar itself has stopped', 'notices when USDC is not worth a dollar', 'opens an incident when Stellar itself stops'],
  ],
  [
    'Nothing here can send to the real network, or sign for it',
    [
      'refuses to send even a perfectly good',
      'has no way to sign',
      'asks only read-only questions',
      'cannot be reached from the code that watches the real network',
    ],
  ],
  [
    'Real money ships switched off, and one switch does not turn it on',
    [
      'ships switched off',
      'stays off when only the switch',
      'has no signer for the real network',
      'no file in this project can both name the real network and send',
      'is a sealed package',
    ],
  ],
  [
    'A real-money lap that is switched off, over a limit, out of date, not approved or changed never flies',
    [
      'says no to ',
      'needs three different people',
      'notices every change to the finished payment',
      'will not take a look at the market that was changed',
      'one rule that says no is enough',
    ],
  ],
  [
    'Lost, edited or shared books cannot hide a loss or free a used approval',
    [
      'notices when the books were deleted',
      'refuses to go on with books',
      'two programs cannot both take the last',
      'counts losses for a day and for good',
      'calls a payment dead only when',
      'no longer remembers that far back',
    ],
  ],
  [
    'Our Soroswap adapter pays what Soroswap says, and never keeps coins',
    ['quotes_exactly_what_soroswaps_own_router', 'never_holds_the_coins', 'refuses_a_bad_price_a_short_payment'],
  ],
  [
    'Our Aquarius adapter asks the pool, never keeps coins, and stops when the code all its pools share is changed',
    [
      'the_aquarius_venue_asks_the_pool_the_right_way_round',
      'the_aquarius_venue_takes_and_pays_only_what_was_agreed',
      'the_aquarius_venue_says_why_it_will_not_trade',
      'the_aquarius_venue_stops_when_the_code_that_all_pools_share',
      'adds one place to both rules, changes no other term',
      'knows the code that many contracts share',
    ],
  ],
  [
    "On Stellar's own exchange the least comes from what the money is worth outside, and a nonsense offer is refused",
    [
      'takes the least from what the money is worth outside',
      'works out what the money is worth from prices outside the exchange',
      'has no opinion when a price is missing',
    ],
  ],
  [
    'A dollar that left for another network is delivered once, and never sent again',
    [
      'finishes a crossing by delivering it once',
      'leaves a crossing alone',
      'forgets a crossing that never left',
      'keeps the digit that cannot cross',
      'never writes off a payment',
    ],
  ],
  [
    'A program that pays is charged once, however often it asks',
    [
      'charges once, however often',
      'finds a payment whose answer was lost',
      'never lets one payment buy two',
      'paying_twice_for_one_order',
    ],
  ],
  [
    'A buyer signs again only when its last approval can never be used, also when the payment service accepts one and never sends it',
    [
      'signs another approval only once the last one can never be used',
      'shows the same approval again for as long as it could still be used',
      'only after it accepted three and sent none',
      'does not try again when the payment itself is wrong',
      'passes the same payment on again when the service did not send it',
      'stops passing a payment on after five times',
      'signs again when an approval ran out before it was finished',
    ],
  ],
  [
    'An agent can spend within its limits and no further, and can be dismissed',
    ['an_agent_can_pay_within_its_limits', 'an_agent_can_do_nothing_but', 'removing_the_rule_ends', 'cannot_borrow_the_owners_powers'],
  ],
  [
    'Private amounts and keys cannot be written down, not even in an error',
    ['cannot write a secret down', 'lets the named auditor read', 'refuses to export secrets'],
  ],
  [
    'Another contract can refuse to trade while the dollar has not come home, and one reporter alone cannot mislead it',
    [
      'publishes a lap with any two reporters',
      'the_treasury_only_trades_while',
      'one_reporter_is_never_enough',
      'old_future_and_overlong_reports',
      'the_owner_can_always_leave',
    ],
  ],
  [
    'No long random run of trades makes a coin appear, breaks a limit or lets a refusal change anything',
    ['no_random_sequence_makes_money_appear_or_breaks_a_limit'],
  ],
  [
    'A server of any other network is refused before it is asked anything else',
    ['refuses a server of any other network, and asks it nothing more'],
  ],
  [
    'A receipt that was changed, or signed by somebody else, is found out',
    [
      'names exactly what is wrong',
      'signed by someone else',
      'catches every kind of lie',
      'catches a swapped, missing or changed leg',
      'finds any change to it',
      'knows its own receipts from ours',
      'knows a receipt from the public link',
    ],
  ],
  [
    'Why a trade was refused can still be checked when no server remembers it: Stellar keeps a fingerprint of the answer',
    [
      'takes an answer only from words that the ledger has the fingerprint of',
      'keeps the words of whatever settles',
      'tells apart "no reason" and "I no longer know"',
      'checks old words against the public record, long after every server forgot them',
      'checks why the last trade was refused, long after the servers forgot it',
      'does not call a lap complete when our guard refused the last trade for another reason',
      'checks a refusal for good',
      'calls nothing wrong only because Stellar no longer keeps it',
      'can still show why every refusal in the receipts we ship was one',
      "holds a contract's no against the fingerprint",
    ],
  ],
  [
    'The live page goes on after a lost connection, without gaps or repeats',
    ['continues after a reconnect', 'an expired session stops working'],
  ],
  [
    'Strangers cannot use up the server, act for others, or reach our files',
    [
      'turns down bodies that are too large',
      'as text, never as a command',
      'lets no visitor act on what belongs to another',
      'believes a claimed address only',
      'limits sessions per visitor',
      'where our keys are',
    ],
  ],
  [
    'Alerts are signed, never go to a private address, and stop when nobody listens',
    ['knows a private address', 'never follows a redirect', 'signs so that nothing can be changed', 'stops after three of those'],
  ],
  [
    'The database is copied while it runs, and can be put back without forgetting money on its way',
    [
      'goes back to a backup, and remembers',
      'copies every file and folder exactly',
      'keeps only the newest copies',
      'refuses a database that another program',
    ],
  ],
  [
    'A small disk does not fill up: old details go and old receipts are packed, and every answer stays the same',
    [
      'lets go of old details, and changes no count',
      'everything anyone can ask about it stays exactly the same',
      'gives every part of a real Full Orbit back exactly, and packs it far smaller',
      'packs an old trial as well, and gives it back exactly',
      "keeps the database's own log small",
      'keeps fewer copies on a small disk',
      'warns an outside watchdog before the disk is full',
    ],
  ],
  [
    'From your own amount to an approved trade: only what you approved, and only once',
    ['approves nothing else', 'approves only what was offered', 'trades only what was approved', 'gives up waiting without trading'],
  ],
  [
    'A server that goes silent, blank or too busy for a while, or loses a payment we gave it, does not cost a lap, and is never blamed on the route',
    [
      'asks again when a server takes the question',
      'keeps asking through a long silence',
      'outlasts any mix of silence',
      'outlasts a server that says',
      'asks again when the server says that it is broken itself',
      'never calls a broken server a refusal',
      'takes a real refusal at once',
      'its whole minute, however long the network took',
      'sends the same transaction again when the network drops it',
      'gives the same transaction to the other provider too',
      'stops waiting when an answer breaks off half way',
    ],
  ],
  [
    'A refusal is put down to the contract that gave it, in its own words. One that only means we were too late is our fault',
    [
      'reads who said no, and why',
      'tells a no from the market apart from our own bad estimate',
      'admits it when nobody kept the reason',
      'blames the route only for what the route did',
      "never reads one contract's number with the words of another",
      'names the pool only when the pool or the guard said no',
      "takes our guard's no as a no only when it came in time",
      'our own connection was too slow, and judges nobody',
      'writes a refusal down only when the guard could judge',
      'counts the age of a price from when it was set',
    ],
  ],
  [
    'When our own prices got too old, we set new ones and ask again, and only while nothing was sent',
    [
      'as long as nothing was sent',
      'writes down only the last answer',
      "lets our guard's no pass as an answer, but no other error",
      'lets a step ask again only until our guard has allowed it',
      'shares one refresh while the price is young',
    ],
  ],
  [
    "A trip is as patient with other people's servers, and calls our own silence our fault",
    [
      'asks again after silence and after an answer it cannot use',
      'gives what the last try got once the time is up',
      'looks real coins up again until all of them are there',
      'waits for a silent server, on both sides of the counter',
      'reaches the network through the same fetch',
      'never takes silence for a no',
      "believes Arc's own record when the answer to sending was lost",
      "never takes a stranger's trade for a wrong price of ours",
    ],
  ],
  [
    'A reply that breaks off half way is a lost one, never an empty one',
    [
      'stops waiting when an answer breaks off half way and the time is up',
      'makes the Stellar library say what went wrong when a server breaks off in the middle of an answer',
    ],
  ],
  [
    'When public servers do not answer, a receipt is "cannot tell", never "false"',
    ['asks the public record again', 'apart from "we could not find out"'],
  ],
  [
    'A contract built from this source can be matched to the live one on any system, and one changed byte is found',
    ['differs only in the order of its functions', 'is never recognised after any single byte'],
  ],
  [
    'Halley needs no settings, and will not start on one that is wrong or unsafe',
    ['needs no settings, and the example file', 'will not start on a setting that is wrong or unsafe'],
  ],
  [
    'A Full Orbit is one dollar all the way, and says where it stopped',
    [
      'follows one dollar to the end',
      'says exactly where the dollar stopped',
      'never blames an app for our own fault',
      'without starting any leg twice',
    ],
  ],
  [
    'Full Orbits also leave by themselves, one in each slot, and take none away from visitors',
    [
      'sends one orbit in each slot',
      'leaves visitors all of their own orbits',
      'names an app only when the app stopped it',
      'opens an incident at the app that stopped the dollar',
    ],
  ],
  [
    'The report of how it has been running hides nothing: what was due, what got home, and why the rest did not',
    [
      'counts what was due against what ran',
      'counts every lap that was ever due',
      'counts every slot, and hides no orbit',
      'counts a payment when it was sent',
      'measures how long a transaction took to settle',
    ],
  ],
  [
    'Whoever takes a private copy of the route is the only one who can change it, and nobody gets a used copy',
    [
      'takes our own key off in the same transaction',
      'gives each copy away once',
      'never gives away a copy whose prices are too old',
      'has no card that can touch anything outside its own copy',
    ],
  ],
  [
    'Halley answers about a secret break on Stellar before it reads what was done, and a miss counts as a miss',
    [
      'answers on Stellar next, and only then reads what was done',
      'never asks who is in charge of a copy, or what that person did',
      'so that nobody can change it afterwards, not even us',
      'counts no answer, and "we cannot tell", against us',
      'does not take credit for a trip that was refused before',
      'counts our own tests apart, and hides no miss',
      'puts a wrong answer first, and never hides it',
    ],
  ],
  [
    'The standalone exam and the server grade the same answers alike',
    ['uses nothing but Node itself', 'marks it the way our server does', 'finds every saved answer unchanged'],
  ],
  ['Any website may read from Halley and ask how much can go. None can start anything', ['lets a page on any other website read']],
  [
    'A link leads anyone to its page, and shows the right address and picture when it is shared',
    ['knows every page of the website', 'gives a link preview the whole address of its picture'],
  ],
]
const names = [...tests]
const contracts = stages.find(s => s.name === 'Contract tests')!.result
const rows = CLAIMS.map(([claim, parts]) => {
  const looked = parts.map(part => names.filter(([name]) => name.includes(part)))
  const missing = parts.filter((_part, i) => !looked[i]!.length)
  // Contract tests are named like_this. Without Rust they are left out, and the line says so.
  const lacking = contracts === 'not run' ? missing.filter(m => /^\w+$/.test(m) && m.includes('_')) : []
  const broken = looked
    .flat()
    .filter(([, ok]) => !ok)
    .map(([name]) => name)
  const gone = missing.filter(m => !lacking.includes(m))
  const count = new Set(looked.flat().map(([name]) => name)).size
  const result =
    broken.length || gone.length
      ? `**FAILED**: ${[...broken, ...gone.map(g => `there is no test for "${g}"`)].join('; ')}`
      : `passed, ${count} test${count === 1 ? '' : 's'}${lacking.length ? `. ${lacking.length} contract test(s) not run` : ''}`
  return { claim, result, ok: !broken.length && !gone.length }
})
const text = `# What was checked

Made by \`pnpm check\` on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC, at commit \`${commit}\`${changed ? ', with changes that were not committed' : ''}. Run it yourself: it needs no server, key or account.

| Check | Result | |
|---|---|---|
${stages.map(s => `| ${s.name} | ${s.result === 'FAILED' ? '**FAILED**' : s.result} | ${s.detail.replaceAll('|', '/').replaceAll('\n', ' ')} |`).join('\n')}

| What must be true | Result |
|---|---|
${rows.map(r => `| ${r.claim} | ${r.result.replaceAll('|', '/')} |`).join('\n')}
`
console.log(`\n${text}`)
if (values.out) await writeFile(values.out, text)
// 3 means that nothing is wrong, but something could not be found out.
const wrong = !rows.every(r => r.ok) || stages.some(s => s.result === 'FAILED')
process.exitCode = wrong ? 1 : stages.some(s => s.result === 'cannot tell') ? 3 : 0
