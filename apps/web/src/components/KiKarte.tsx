import type { KiAktion, KiAktionStatus } from '@manager/shared'
import { useState } from 'react'
import { Link } from 'react-router-dom'

import { ApiRequestError } from '../lib/api'
import { useKiAktion, type KiHandgriff } from '../lib/ki'
import { CheckIcon } from './icons'

/** So viele Zeilen zeigt eine Karte von sich aus. */
const ZEILEN = 8

const STATUS: Record<KiAktionStatus, { text: string; farbe: string }> = {
  offen: { text: 'Vorschlag', farbe: 'text-brand-700 dark:text-brand-300' },
  erledigt: { text: 'Erledigt', farbe: 'text-emerald-700 dark:text-emerald-400' },
  verworfen: { text: 'Verworfen', farbe: 'text-slate-500 dark:text-slate-400' },
  fehler: { text: 'Nicht erledigt', farbe: 'text-red-600 dark:text-red-400' },
  zurueckgenommen: { text: 'Rückgängig gemacht', farbe: 'text-slate-500 dark:text-slate-400' },
}

const KNOPF =
  'min-h-11 rounded-xl px-4 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50'

/**
 * Die Karten einer Antwort: was der Assistent getan hat oder tun möchte.
 *
 * Sind mehrere offen, genügt ein Knopf für alle. Bestätigt wird der Reihe
 * nach – eine Karte kann auf eine frühere bauen, etwa ein Dokument auf die
 * Kategorie, in die es soll.
 */
export function KiKarten({ aktionen, gesperrt }: { aktionen: KiAktion[]; gesperrt: boolean }) {
  const aendere = useKiAktion()
  const [inArbeit, setInArbeit] = useState<string | null>(null)
  const [fehler, setFehler] = useState<Record<string, string>>({})
  const offene = aktionen.filter((aktion) => aktion.status === 'offen')
  // Was sich nicht zurücknehmen lässt, will einen eigenen Tipp.
  const zusammen = offene.filter((aktion) => !aktion.heikel)

  async function tue(was: KiHandgriff, betroffene: readonly KiAktion[]): Promise<void> {
    setFehler({})
    for (const { id } of betroffene) {
      setInArbeit(id)
      try {
        await aendere.mutateAsync({ id, was })
      } catch (error) {
        const text = error instanceof ApiRequestError ? error.message : 'Das hat nicht geklappt.'
        setFehler((bisher) => ({ ...bisher, [id]: text }))
      }
    }
    setInArbeit(null)
  }

  if (aktionen.length === 0) return null
  const zu = gesperrt || inArbeit !== null

  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {aktionen.map((aktion) => (
          <Karte
            key={aktion.id}
            aktion={aktion}
            gesperrt={zu}
            arbeitet={inArbeit === aktion.id}
            fehler={fehler[aktion.id]}
            onTue={(was) => void tue(was, [aktion])}
          />
        ))}
      </ul>
      {zusammen.length > 1 ? (
        <button
          onClick={() => void tue('bestaetigen', zusammen)}
          disabled={zu}
          className={`${KNOPF} w-full bg-brand-800 text-white hover:bg-brand-700`}
        >
          {zusammen.length === offene.length ? 'Alle' : 'Die anderen'} {zusammen.length} bestätigen
        </button>
      ) : null}
    </div>
  )
}

function Karte({
  aktion,
  gesperrt,
  arbeitet,
  fehler,
  onTue,
}: {
  aktion: KiAktion
  gesperrt: boolean
  arbeitet: boolean
  fehler: string | undefined
  onTue: (was: KiHandgriff) => void
}) {
  const [alle, setAlle] = useState(false)
  const { status, zeilen } = aktion
  const vorbei = status === 'verworfen' || status === 'zurueckgenommen'
  const sichtbar = alle || zeilen.length <= ZEILEN + 1 ? zeilen : zeilen.slice(0, ZEILEN)

  return (
    <li
      aria-label={aktion.titel}
      className={`rounded-xl border p-3 ${
        status === 'offen'
          ? 'border-brand-300 bg-brand-50 dark:border-brand-700 dark:bg-brand-900/40'
          : 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950/60'
      }`}
    >
      <p className={`flex items-center gap-1.5 text-xs font-semibold ${STATUS[status].farbe}`}>
        {status === 'erledigt' ? <CheckIcon className="!size-4" /> : null}
        {STATUS[status].text}
        {/* Die Nummer braucht es, weil der Assistent sie nennt: „V3 musst du noch bestätigen." */}
        <span className="ml-auto font-normal text-slate-400">V{aktion.nr}</span>
      </p>

      <div className={vorbei ? 'opacity-60' : ''}>
        <p className={`mt-0.5 text-sm font-semibold ${vorbei ? 'line-through' : ''}`}>
          {aktion.titel}
        </p>
        {sichtbar.length > 0 ? (
          <ul className="mt-1.5 space-y-0.5 text-sm text-slate-700 dark:text-slate-300">
            {sichtbar.map(({ name, wert }, nr) => (
              <li key={nr} className="flex gap-2 [overflow-wrap:anywhere]">
                {name ? (
                  <span className="w-28 shrink-0 text-slate-500 dark:text-slate-400">{name}</span>
                ) : (
                  <span className="text-slate-400" aria-hidden="true">
                    •
                  </span>
                )}
                <span className="min-w-0 whitespace-pre-line">{wert}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {sichtbar.length < zeilen.length ? (
          <button
            onClick={() => setAlle(true)}
            className="min-h-10 text-sm font-medium text-brand-700 dark:text-brand-300"
          >
            Alle {zeilen.length} anzeigen
          </button>
        ) : null}
      </div>

      {aktion.meldung ? (
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{aktion.meldung}</p>
      ) : null}
      {status === 'offen' && aktion.heikel ? (
        <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">
          Das lässt sich nicht rückgängig machen.
        </p>
      ) : null}
      {fehler ? (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      ) : null}

      {status === 'offen' ? (
        <div className="mt-3 flex gap-2">
          <button
            onClick={() => onTue('bestaetigen')}
            disabled={gesperrt}
            className={`${KNOPF} bg-brand-800 text-white hover:bg-brand-700`}
          >
            {arbeitet ? 'Einen Moment …' : 'Bestätigen'}
          </button>
          <button
            onClick={() => onTue('verwerfen')}
            disabled={gesperrt}
            className={`${KNOPF} text-slate-600 hover:bg-black/5 dark:text-slate-400 dark:hover:bg-white/10`}
          >
            Verwerfen
          </button>
        </div>
      ) : null}

      {status === 'erledigt' && (aktion.pfad || aktion.rueckgaengig) ? (
        <div className="-mb-1.5 -ml-2 mt-1 flex">
          {aktion.pfad ? (
            <Link
              to={aktion.pfad}
              className="grid min-h-11 place-items-center rounded-xl px-2 text-sm font-semibold text-brand-700 dark:text-brand-300"
            >
              Öffnen
            </Link>
          ) : null}
          {aktion.rueckgaengig ? (
            <button
              onClick={() => onTue('rueckgaengig')}
              disabled={gesperrt}
              className="min-h-11 rounded-xl px-2 text-sm font-semibold text-slate-600 transition disabled:opacity-50 dark:text-slate-400"
            >
              {arbeitet ? 'Einen Moment …' : 'Rückgängig'}
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}
