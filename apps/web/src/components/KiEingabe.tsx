import { KI_DATEIEN_JE_FRAGE, KI_FRAGE_MAX, type Bereich, type KiDatei } from '@manager/shared'
import {
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { ApiRequestError } from '../lib/api'
import { DATEI_ACCEPT } from '../lib/dateitypen'
import { useKiDatei, useKiDateiWeg, useKiFrage, useKiStopp } from '../lib/ki'
import { aendereSitzung, useKiSitzung } from '../lib/kiSitzung'
import { diktiere, kannDiktieren, type Diktat } from '../lib/sprache'
import { beendeVorlesen } from '../lib/vorlesen'
import { AttachIcon, MicIcon, SendIcon, StopIcon } from './icons'

const RUND =
  'grid size-11 shrink-0 place-items-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-40'
const LEISE = 'text-slate-500 hover:bg-black/5 dark:text-slate-400 dark:hover:bg-white/10'

/**
 * Das Eingabefeld am unteren Rand: Text, Dateien, Diktat und der Schalter
 * „Direkt ausführen".
 */
export function KiEingabe({
  bereich,
  dateien,
  direkt,
  onDirekt,
  onHoehe,
}: {
  bereich: Bereich
  /** Schon hochgeladen, geht mit der nächsten Frage mit. */
  dateien: KiDatei[]
  direkt: boolean
  onDirekt: (direkt: boolean) => void
  /** Meldet, wie viel Platz die Seite unten freihalten muss. */
  onHoehe: (hoehe: number) => void
}) {
  const { entwurf, lauf } = useKiSitzung()
  const frage = useKiFrage(bereich)
  const stopp = useKiStopp(bereich)
  const anhang = useAnhang(bereich, dateien.length, lauf !== null)
  const diktat = useDiktat()
  const dateiWeg = useKiDateiWeg(bereich)

  const feld = useRef<HTMLTextAreaElement>(null)
  const auswahl = useRef<HTMLInputElement>(null)
  const kasten = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = kasten.current
    if (!element) return
    const beobachter = new ResizeObserver(() => onHoehe(element.offsetHeight))
    beobachter.observe(element)
    return () => beobachter.disconnect()
  }, [onHoehe])

  // Das Feld wächst mit dem Text, bis die CSS-Höhe es begrenzt.
  useLayoutEffect(() => {
    const element = feld.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [entwurf])

  const bereit = (entwurf.trim() !== '' || dateien.length > 0) && anhang.laedt.length === 0

  function sende(event?: FormEvent) {
    event?.preventDefault()
    if (lauf) return stopp.mutate()
    if (!bereit) return
    diktat.beende()
    frage.mutate({ frage: entwurf.trim(), direkt })
  }

  function onKeyDown(event: KeyboardEvent) {
    // isComposing: Enter bestätigt gerade ein Wort der Bildschirmtastatur.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (!lauf) sende()
  }

  function onPaste(event: ClipboardEvent) {
    const files = [...event.clipboardData.files]
    if (files.length === 0) return
    event.preventDefault()
    anhang.fuegeAn(files)
  }

  return (
    <div
      ref={kasten}
      // Im Manager über der Navigationsleiste. Die DocBase hat keine.
      className={`pb-safe fixed inset-x-0 z-10 bg-gradient-to-t from-slate-50 via-slate-50 to-transparent px-3 pt-4 dark:from-slate-950 dark:via-slate-950 ${
        bereich === 'docbase' ? 'bottom-0' : 'bottom-14'
      }`}
    >
      <form
        onSubmit={sende}
        className="mx-auto mb-2 max-w-2xl rounded-2xl border border-slate-300 bg-white p-1.5 shadow-sm focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/30 dark:border-slate-700 dark:bg-slate-900"
      >
        {anhang.meldung || diktat.meldung ? (
          <p role="status" className="px-2.5 pt-1.5 text-sm text-slate-600 dark:text-slate-400">
            {anhang.meldung || diktat.meldung}
          </p>
        ) : null}

        {dateien.length > 0 || anhang.laedt.length > 0 ? (
          <ul className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto px-1 pt-1" aria-label="Dateien zur Frage">
            {dateien.map((datei) => (
              <li
                key={datei.id}
                className="flex max-w-full items-center rounded-xl bg-slate-100 pl-3 text-sm dark:bg-slate-800"
              >
                <span className="min-w-0">
                  <span className="block truncate">{datei.name}</span>
                  {datei.lesbar === 'nein' ? (
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Lässt sich ablegen, aber nicht lesen
                    </span>
                  ) : null}
                </span>
                <button
                  type="button"
                  onClick={() => dateiWeg.mutate(datei)}
                  disabled={lauf !== null}
                  aria-label={`„${datei.name}" entfernen`}
                  className="grid size-10 shrink-0 place-items-center text-slate-500 disabled:opacity-40"
                >
                  ✕
                </button>
              </li>
            ))}
            {anhang.laedt.map(({ nr, name }) => (
              <li
                key={`laedt-${nr}`}
                className="flex min-h-10 max-w-full animate-pulse items-center rounded-xl bg-slate-100 px-3 text-sm text-slate-500 dark:bg-slate-800 dark:text-slate-400"
              >
                <span className="truncate">{name} …</span>
              </li>
            ))}
          </ul>
        ) : null}

        <textarea
          ref={feld}
          value={entwurf}
          onChange={(event) => {
            // Wer tippt, verbessert den erkannten Text: Das Diktat darf ihn nicht mehr überschreiben.
            diktat.beende()
            aendereSitzung({ entwurf: event.target.value })
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          rows={1}
          maxLength={KI_FRAGE_MAX}
          enterKeyHint="send"
          placeholder="Frage oder Auftrag"
          aria-label="Frage oder Auftrag"
          className="block max-h-[35dvh] w-full resize-none overflow-y-auto bg-transparent px-2.5 py-2 text-base outline-none placeholder:text-slate-400"
        />

        <div className="flex items-center">
          <input
            ref={auswahl}
            type="file"
            multiple
            accept={DATEI_ACCEPT}
            className="hidden"
            onChange={(event) => {
              anhang.fuegeAn([...(event.target.files ?? [])])
              // Sonst meldet dieselbe Datei beim zweiten Mal keine Änderung.
              event.target.value = ''
            }}
          />
          <button
            type="button"
            onClick={() => auswahl.current?.click()}
            disabled={lauf !== null}
            aria-label="Datei anhängen"
            className={`${RUND} ${LEISE}`}
          >
            <AttachIcon />
          </button>
          {kannDiktieren ? (
            <button
              type="button"
              onClick={diktat.schalte}
              disabled={lauf !== null}
              aria-label="Diktieren"
              aria-pressed={diktat.laeuft}
              className={`${RUND} ${diktat.laeuft ? 'animate-pulse bg-red-600 text-white' : LEISE}`}
            >
              <MicIcon />
            </button>
          ) : null}

          <button
            type="button"
            role="switch"
            aria-checked={direkt}
            onClick={() => onDirekt(!direkt)}
            className="ml-auto flex min-h-11 items-center gap-2 rounded-full px-2 text-right text-sm font-medium leading-tight text-slate-600 dark:text-slate-300"
          >
            Direkt ausführen
            <span
              className={`flex h-6 w-10 items-center rounded-full p-0.5 transition ${
                direkt ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-600'
              }`}
              aria-hidden="true"
            >
              <span
                className={`size-5 rounded-full bg-white shadow transition ${direkt ? 'translate-x-4' : ''}`}
              />
            </span>
          </button>

          <button
            type="submit"
            disabled={lauf ? stopp.isPending : !bereit}
            aria-label={lauf ? 'Anhalten' : 'Senden'}
            className={`${RUND} ml-1 bg-brand-800 text-white hover:bg-brand-700`}
          >
            {lauf ? <StopIcon /> : <SendIcon />}
          </button>
        </div>
      </form>
    </div>
  )
}

/** Dateien annehmen – gewählt, eingefügt oder auf die Seite gezogen. */
function useAnhang(bereich: Bereich, wartend: number, gesperrt: boolean) {
  const { mutateAsync } = useKiDatei(bereich)
  const [laedt, setLaedt] = useState<{ nr: number; name: string }[]>([])
  const [meldung, setMeldung] = useState('')
  const naechste = useRef(0)
  const belegt = wartend + laedt.length

  const fuegeAn = useCallback(
    (files: File[]) => {
      if (gesperrt || files.length === 0) return
      const platz = Math.max(0, KI_DATEIEN_JE_FRAGE - belegt)
      const neue = files.slice(0, platz).map((file) => ({ nr: ++naechste.current, file }))
      setMeldung(files.length > platz ? `Höchstens ${KI_DATEIEN_JE_FRAGE} Dateien auf einmal.` : '')
      setLaedt((bisher) => [...bisher, ...neue.map(({ nr, file }) => ({ nr, name: file.name }))])

      // Eine nach der anderen: Mehrere grosse Fotos zugleich sind für ein Telefon zu viel.
      void (async () => {
        for (const { nr, file } of neue) {
          try {
            await mutateAsync(file)
          } catch (error) {
            setMeldung(
              error instanceof ApiRequestError
                ? error.message
                : `„${file.name}" liess sich nicht hochladen.`,
            )
          }
          setLaedt((bisher) => bisher.filter((datei) => datei.nr !== nr))
        }
      })()
    },
    [belegt, gesperrt, mutateAsync],
  )

  useEffect(() => {
    const hatDateien = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false
    const darueber = (event: DragEvent) => {
      if (hatDateien(event)) event.preventDefault()
    }
    const losgelassen = (event: DragEvent) => {
      if (!hatDateien(event)) return
      event.preventDefault()
      fuegeAn([...(event.dataTransfer?.files ?? [])])
    }
    window.addEventListener('dragover', darueber)
    window.addEventListener('drop', losgelassen)
    return () => {
      window.removeEventListener('dragover', darueber)
      window.removeEventListener('drop', losgelassen)
    }
  }, [fuegeAn])

  return { laedt, meldung, fuegeAn }
}

function useDiktat() {
  const laufend = useRef<Diktat | null>(null)
  const [laeuft, setLaeuft] = useState(false)
  const [meldung, setMeldung] = useState('')
  const { entwurf } = useKiSitzung()

  const beende = useCallback(() => laufend.current?.beende(), [])

  function schalte() {
    if (laufend.current) return beende()
    // Sonst schriebe das Mikrofon die vorgelesene Antwort mit.
    beendeVorlesen()
    const vorher = entwurf.trim()
    setLaeuft(true)
    setMeldung('Hört zu … Zum Beenden nochmals auf das Mikrofon tippen.')
    laufend.current = diktiere({
      beiText: (text) =>
        aendereSitzung({ entwurf: [vorher, text].filter(Boolean).join(' ').slice(0, KI_FRAGE_MAX) }),
      beiEnde: (grund) => {
        laufend.current = null
        setLaeuft(false)
        setMeldung(grund)
      },
    })
  }

  // Im Hintergrund hört die App nicht weiter mit.
  useEffect(() => {
    const beiWechsel = () => {
      if (document.hidden) beende()
    }
    document.addEventListener('visibilitychange', beiWechsel)
    return () => {
      document.removeEventListener('visibilitychange', beiWechsel)
      beende()
    }
  }, [beende])

  return { laeuft, meldung, schalte, beende }
}
