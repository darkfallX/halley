import type { Evidence } from '@orbit/sdk'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { halley, useLoad } from '../lib/api.ts'
import { type Claim, type Files, HALLEY, type Looked, type Signed, checkFiles, claims, inTurn, lookUp } from '../lib/check.ts'
import { explorer, short } from '../lib/format.ts'
import { zip } from '../lib/zip.ts'
import { NotHere, Tx, Waiting } from '../parts/States.tsx'
import { useSky } from '../sky/Sky.tsx'

type Checked = { signed: Signed[] | null; claims: Claim[]; looked: Map<string, Looked>; problem: string | null }
const THIS_SITE = 'this site'
const NOTHING: Checked = { signed: null, claims: [], looked: new Map(), problem: null }

/** Runs every check in the visitor's own browser, and starts again when the files change. */
function useChecks(files: Files | null) {
  const [state, setState] = useState<Checked>(NOTHING)
  useEffect(() => {
    if (!files) return setState(NOTHING)
    let gone = false
    void (async () => {
      try {
        // Somebody else's copy of Halley signs with its own key. We say so, because then you are trusting whoever runs it.
        const own = await halley.addresses().then(
          a => a.evidenceKey,
          () => null,
        )
        const known = own === null || HALLEY.some(h => h.key === own)
        const signed = await checkFiles(files, known ? HALLEY : [...HALLEY, { name: THIS_SITE, key: own }])
        const list = claims(files)
        if (gone) return
        setState({ ...NOTHING, signed, claims: list })
        const looked = new Map<string, Looked>()
        await inTurn(
          list,
          6,
          c => (gone ? Promise.resolve('no answer' as const) : lookUp(c)),
          (c, r) => {
            looked.set(c.hash, r)
            if (!gone) setState(old => ({ ...old, looked: new Map(looked) }))
          },
        )
      } catch {
        if (!gone)
          setState({
            ...NOTHING,
            problem: 'This browser cannot check this kind of signature. Try a newer one, or use the command line tool.',
          })
      }
    })()
    return () => void (gone = true)
  }, [files])
  return state
}

export default function Receipt() {
  const { id = '' } = useParams()
  const about = useLoad(() => halley.evidence(id), null, id)
  const real = useLoad(() => halley.evidenceFiles(id), null, id)
  const [forged, setForged] = useState<Files | null>(null)
  const files = forged ?? real.data
  const checks = useChecks(files)
  const lead = useRef<HTMLDivElement>(null)
  useSky({ route: 'calm', words: () => lead.current })

  const parts = checks.signed ?? []
  const all = parts.flatMap(p => Object.values(p.files))
  const goodFiles = all.filter(v => v === 'good').length
  const goodSignatures = parts.filter(p => p.signature).length
  const results = [...checks.looked.values()]
  const agree = results.filter(r => r === 'agrees').length
  const wrong = parts.some(p => !p.signature) || all.some(v => v !== 'good') || results.some(r => r === 'differs' || r === 'not found')
  const silent = results.filter(r => r === 'no answer').length
  const done = checks.signed !== null && results.length === checks.claims.length
  const command = files?.['verify.md']?.match(/`(.+)`/)?.[1]

  /** Changes one digit, to show that the check is real. Nothing is sent anywhere. */
  const forge = () => {
    const name = Object.keys(real.data!).find(f => /(report|journey|experiment|orbit)\.json$/.test(f))!
    setForged({ ...real.data!, [name]: real.data![name]!.replace(/\d(?=\D*$)/, d => String((Number(d) + 1) % 10)) })
  }
  const save = () => {
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(zip(real.data!)), download: `halley-${id}.zip` })
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
  }
  return (
    <main className="page">
      <section className="lead">
        <div ref={lead}>
          {real.error ? (
            <NotHere of={real} what="receipt">
              <Link className="b" to="/fly">
                Find the dollar
              </Link>
            </NotHere>
          ) : !files ? (
            <>
              <h1>The receipt.</h1>
              <Waiting>Getting the signed files</Waiting>
            </>
          ) : (
            <>
              <div aria-live="polite">
                <h1 className={wrong ? 'alarm' : ''}>
                  {checks.problem
                    ? 'We cannot check it here.'
                    : wrong
                      ? 'Something was changed.'
                      : done
                        ? silent
                          ? 'Good so far.'
                          : 'It all adds up.'
                        : 'Checking it here.'}
                </h1>
                <p>
                  {checks.problem ??
                    (forged
                      ? 'You changed one digit in one file. The check caught it.'
                      : 'Your own browser is doing this. It asks the public record, not us.')}
                </p>
              </div>
              <ul className="tally">
                <li>
                  <b>
                    {goodSignatures}/{parts.length || '…'}
                  </b>
                  signatures
                </li>
                <li>
                  <b>
                    {goodFiles}/{all.length || '…'}
                  </b>
                  files unchanged
                </li>
                <li>
                  <b>
                    {agree}/{checks.claims.length}
                  </b>
                  transactions found
                </li>
              </ul>
              {silent > 0 && <p className="hint">{silent} could not be looked up just now, which says nothing about them.</p>}
              <div className="go">
                <button className="b" onClick={save}>
                  Download it
                </button>
                <button className="b two" onClick={() => (forged ? setForged(null) : forge())}>
                  {forged ? 'Put it back' : 'Try to cheat'}
                </button>
              </div>
            </>
          )}
        </div>
      </section>
      {files && (
        <div className="sheets">
          {about.data && about.data.parts.length > 0 && <Parts of={about.data} />}
          <section className="sheet">
            <h2>Transactions</h2>
            {checks.claims.length === 0 ? (
              <p>{checks.signed ? 'This one sent nothing on Stellar.' : 'Reading the files.'}</p>
            ) : (
              <ul className="ledger">
                {checks.claims.map(c => {
                  const r = checks.looked.get(c.hash)
                  return (
                    <li key={c.hash} className={r === 'differs' || r === 'not found' ? 'alarm' : ''}>
                      <Tx href={explorer[c.network](c.hash)}>{short(c.hash)}</Tx>
                      <span>
                        {c.network === 'testnet' ? 'Stellar' : 'Arc'}
                        {c.ok === false ? ', undone' : ''}
                        {c.refused ? `, refused with code ${c.refused.code}` : ''}
                      </span>
                      <b>{r ?? 'looking'}</b>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
          <section className="sheet">
            <h2>Files</h2>
            {parts.map(p => (
              <details key={p.folder} open={p.folder === '' || !p.signature || Object.values(p.files).some(v => v !== 'good')}>
                <summary>
                  {p.folder ? p.folder.replace(/\/$/, '') : 'The whole thing'}
                  <span className={p.signature ? '' : 'alarm'}>{p.signature ? `signed by ${p.signature}` : 'the signature is wrong'}</span>
                </summary>
                <ul className="ledger">
                  {Object.entries(p.files).map(([name, v]) => (
                    <li key={name} className={v === 'good' ? '' : 'alarm'}>
                      <span>{name}</span>
                      <b>{v === 'good' ? 'unchanged' : v === 'extra' ? 'not signed for' : v}</b>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
            <p className="hint">
              {parts.some(p => p.signature === THIS_SITE)
                ? 'The copy of Halley behind this page signed it, with a key that only it has. Its transactions are on the public record all the same.'
                : 'Our keys are built into this page. They are also in config/testnet in the code.'}{' '}
              {command && (
                <>
                  To check every amount as well, unpack the download, and run this in a copy of our code: <code>{command}</code>
                </>
              )}
            </p>
          </section>
        </div>
      )}
    </main>
  )
}

const Parts = ({ of }: { of: Evidence }) => (
  <section className="sheet">
    <h2>Its parts</h2>
    <ul className="chips">
      {of.parts.map(p => (
        <li key={p.id}>
          <Link className="b two small" to={`/receipt/${p.id}`}>
            {p.name}
          </Link>
        </li>
      ))}
    </ul>
  </section>
)
