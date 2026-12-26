import { useEffect, useRef, useState } from 'react'

import { kannVorlesen, liesVor } from '../lib/vorlesen'
import { PlayIcon, StopIcon } from './icons'

/** Die Antwort vorlesen lassen. Beginnt eine andere, hört diese auf. */
export function KiVorlesen({ text }: { text: string }) {
  const [liest, setLiest] = useState(false)
  const [meldung, setMeldung] = useState('')
  const halteAn = useRef<(() => void) | null>(null)

  // Wer die Seite verlässt oder ein neues Gespräch beginnt, will nichts mehr hören.
  // Beim Neuladen spräche der Browser sonst weiter, ohne Knopf zum Anhalten.
  useEffect(() => {
    const beende = () => halteAn.current?.()
    window.addEventListener('pagehide', beende)
    return () => {
      window.removeEventListener('pagehide', beende)
      beende()
    }
  }, [])

  if (!kannVorlesen) return null

  function schalte() {
    if (liest) return halteAn.current?.()
    setMeldung('')
    setLiest(true)
    halteAn.current = liesVor(text, (grund) => {
      setLiest(false)
      setMeldung(grund)
    })
  }

  return (
    <div className="-mb-2.5 -ml-2.5 !mt-1 flex items-center gap-1">
      <button
        type="button"
        onClick={schalte}
        aria-label={liest ? 'Vorlesen beenden' : 'Vorlesen'}
        title={liest ? 'Vorlesen beenden' : 'Vorlesen'}
        className={`grid size-11 shrink-0 place-items-center rounded-full transition active:bg-black/5 dark:active:bg-white/10 ${
          liest ? 'text-brand-700 dark:text-brand-300' : 'text-slate-500 dark:text-slate-400'
        }`}
      >
        {liest ? <StopIcon /> : <PlayIcon />}
      </button>
      {meldung ? (
        <p role="status" className="text-xs text-slate-500 dark:text-slate-400">
          {meldung}
        </p>
      ) : null}
    </div>
  )
}
