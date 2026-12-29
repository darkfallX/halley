import { useState } from 'react'

/** Words to copy as they are. */
export function Code({ text, name }: { text: string; name: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2_000)
    } catch {
      // Without permission to copy, the words can still be selected.
    }
  }
  return (
    <figure className="code">
      <figcaption>
        {name}
        <button className="b two small" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </figcaption>
      <pre className="scrolls" tabIndex={0}>
        <code>{text}</code>
      </pre>
    </figure>
  )
}
