import type { KiAus, KiEintrag, KiStand, PublicUser } from '@manager/shared'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { Button } from '../components/Button'
import { KiEingabe } from '../components/KiEingabe'
import { KiKarten } from '../components/KiKarte'
import { KiSchluessel } from '../components/KiSchluessel'
import { KiText } from '../components/KiText'
import { useLocalSetting } from '../lib/einstellungen'
import { kartenVon, useKiNeu, useKiPruefen, useKiStand, useKiZuhoeren } from '../lib/ki'
import { aendereSitzung, useKiSitzung } from '../lib/kiSitzung'

const DATEI_BEISPIEL = 'Dokument ablegen'
const BEISPIELE = [
  'Setz Milch, Brot, Eier und Butter auf die Einkaufsliste',
  'Notiz: Am Samstag die Winterreifen wechseln',
  'Welche Rechnungen sind noch offen?',
  'Wie viel Zehnten muss ich dieses Jahr noch bezahlen?',
  'Was hat der Strom dieses Jahr gekostet?',
  'Die Putzhilfe war heute drei Stunden da',
]

/**
 * Der KI Assistent: Fragen zu allem, was in der App steht, und Aufträge, die er
 * gleich selbst erledigt.
 *
 * Was er tut, steht als Karte unter seiner Antwort. Ob er dafür zuerst eine
 * Bestätigung braucht, bestimmt der Schalter „Direkt ausführen".
 */
export function Ki({ user }: { user: PublicUser }) {
  const query = useKiStand()
  const stand = query.data
  const { lauf, fehler } = useKiSitzung()
  const [direkt, setDirekt] = useLocalSetting('ki.direkt', ['ein', 'aus'], 'aus')
  const [schluessel, setSchluessel] = useState(false)
  const [unten, setUnten] = useState(0)
  const feld = useRef<HTMLTextAreaElement>(null)
  const auswahl = useRef<HTMLInputElement>(null)

  // Läuft schon eine Antwort, von der diese Seite nichts weiss? Nach dem
  // Neuladen etwa oder vom anderen Gerät aus gestellt.
  const { mutate: hoereZu, isPending: hoertZu } = useKiZuhoeren()
  const dazuschalten = stand?.laeuft === true && !lauf && !hoertZu
  useEffect(() => {
    if (dazuschalten) hoereZu()
  }, [dazuschalten, hoereZu])

  const leer = stand?.verlauf.length === 0 && !lauf
  const folge = useFolgen(stand !== undefined && !leer, [
    stand?.verlauf.length,
    lauf?.text,
    lauf?.aktionen.length,
    fehler,
    unten,
  ])
  const frage = lauf?.frage
  useLayoutEffect(() => {
    if (frage !== undefined) folge()
  }, [frage, folge])

  const setHoehe = useCallback((hoehe: number) => setUnten(hoehe), [])

  function nimmBeispiel(text: string) {
    aendereSitzung({ entwurf: text })
    feld.current?.focus()
  }

  return (
    <div className="space-y-4" style={{ paddingBottom: stand && !stand.aus ? unten - 24 : 0 }}>
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">KI Assistent</h1>
        {stand && !leer ? <NeuesGespraech stand={stand} gesperrt={lauf !== null} /> : null}
      </div>

      {!stand ? (
        query.isError ? (
          <Hinweis titel="Der KI Assistent ist nicht erreichbar" text={query.error.message}>
            <Button variant="secondary" loading={query.isFetching} onClick={() => void query.refetch()}>
              Nochmals versuchen
            </Button>
          </Hinweis>
        ) : (
          <div className="h-32 animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-900" />
        )
      ) : (
        <>
          {leer && !stand.aus ? (
            <section className="space-y-3">
              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                Frag etwas zu euren Daten oder gib einen Auftrag. Dokumente kannst du anhängen, dann
                liest er sie und legt sie ab.
              </p>
              <ul className="flex flex-wrap gap-2">
                <li>
                  <Beispiel onClick={() => auswahl.current?.click()}>📎 {DATEI_BEISPIEL}</Beispiel>
                </li>
                {BEISPIELE.map((text) => (
                  <li key={text}>
                    <Beispiel onClick={() => nimmBeispiel(text)}>{text}</Beispiel>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {stand.verlauf.map((eintrag) => (
            <Austausch key={eintrag.id} frage={eintrag.frage} dateien={eintrag.dateien}>
              {eintrag.antwort ? <KiText text={eintrag.antwort} /> : null}
              <KiKarten aktionen={kartenVon(stand, eintrag.aktionen)} gesperrt={lauf !== null} />
              {eintrag.fehler ? (
                <p className="text-sm text-red-600 dark:text-red-400">{eintrag.fehler}</p>
              ) : null}
              {eintrag.nachgesehen.length > 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Nachgesehen in: {eintrag.nachgesehen.join(' · ')}
                </p>
              ) : null}
            </Austausch>
          ))}

          {lauf ? (
            <Austausch frage={lauf.frage} dateien={lauf.dateien}>
              {lauf.text ? <KiText text={lauf.text} /> : null}
              <KiKarten aktionen={kartenVon(stand, lauf.aktionen)} gesperrt />
              <p role="status" className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                <span className="size-2 shrink-0 animate-pulse rounded-full bg-brand-500" aria-hidden="true" />
                {lauf.schritt} …
              </p>
            </Austausch>
          ) : null}

          {fehler ? (
            <p
              role="alert"
              className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300"
            >
              {fehler}
            </p>
          ) : null}

          {stand.aus ? (
            <Abgeschaltet
              aus={stand.aus}
              istVerwalter={user.isAdmin}
              onSchluessel={() => setSchluessel(true)}
            />
          ) : (
            <>
              <p className="flex flex-wrap items-center gap-x-3 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {direkt === 'ein'
                    ? 'Aufträge erledigt er sofort. Nur was sich nicht rückgängig machen lässt, bestätigst du.'
                    : 'Jeden Auftrag legt er dir zuerst zur Bestätigung vor.'}{' '}
                  Er kann sich irren, kontrolliere Wichtiges.
                </span>
                <span>{verbraucht(stand.verbrauch.prozent)}</span>
                {user.isAdmin ? (
                  <button onClick={() => setSchluessel(true)} className="min-h-10 font-medium underline">
                    Zugang
                  </button>
                ) : null}
              </p>
              <KiEingabe
                feld={feld}
                auswahl={auswahl}
                dateien={lauf ? [] : stand.dateien}
                direkt={direkt === 'ein'}
                onDirekt={(ein) => setDirekt(ein ? 'ein' : 'aus')}
                onHoehe={setHoehe}
              />
            </>
          )}
        </>
      )}

      {schluessel ? (
        <KiSchluessel
          hinterlegt={stand?.aus?.grund !== 'schluessel'}
          onClose={() => setSchluessel(false)}
        />
      ) : null}
    </div>
  )
}

function verbraucht(prozent: number): string {
  const zahl = prozent > 0 && prozent < 1 ? 'unter 1' : String(Math.floor(prozent))
  return `Diesen Monat ${zahl} % verbraucht`
}

/**
 * Bleibt am Ende des Gesprächs, solange man dort ist. Wer nach oben geblättert
 * hat, um etwas nachzulesen, wird nicht weggerissen.
 */
function useFolgen(aktiv: boolean, abhaengig: readonly unknown[]): () => void {
  const amEnde = useRef(true)
  const zumEnde = useCallback(() => {
    amEnde.current = true
    window.scrollTo(0, document.documentElement.scrollHeight)
  }, [])

  useEffect(() => {
    const merke = () => {
      amEnde.current =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 120
    }
    window.addEventListener('scroll', merke, { passive: true })
    return () => window.removeEventListener('scroll', merke)
  }, [])

  useLayoutEffect(() => {
    if (aktiv && amEnde.current) zumEnde()
  }, [aktiv, zumEnde, ...abhaengig])

  return zumEnde
}

function Austausch({
  frage,
  dateien,
  children,
}: {
  frage: string
  dateien: KiEintrag['dateien']
  children: ReactNode
}) {
  return (
    <section className="space-y-2">
      <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand-800 px-4 py-2.5 text-[15px] text-white [overflow-wrap:anywhere]">
        {dateien.length > 0 ? (
          <ul className="mb-1.5 space-y-1 text-sm text-brand-100">
            {dateien.map(({ nr, name }) => (
              <li key={nr}>📎 {name}</li>
            ))}
          </ul>
        ) : null}
        <p className="whitespace-pre-line">{frage}</p>
      </div>
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        {children}
      </div>
    </section>
  )
}

function Beispiel({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="min-h-11 rounded-2xl border border-slate-300 bg-white px-3.5 py-2 text-left text-sm font-medium text-brand-800 transition active:scale-[0.98] dark:border-slate-700 dark:bg-slate-900 dark:text-brand-200"
    >
      {children}
    </button>
  )
}

function Hinweis({
  titel,
  text,
  children,
}: {
  titel: string
  text: string
  children?: ReactNode
}) {
  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <h2 className="font-semibold">{titel}</h2>
      <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">{text}</p>
      {children}
    </section>
  )
}

function Abgeschaltet({
  aus,
  istVerwalter,
  onSchluessel,
}: {
  aus: KiAus
  istVerwalter: boolean
  onSchluessel: () => void
}) {
  const pruefen = useKiPruefen()
  const ohneSchluessel = aus.grund === 'schluessel'
  return (
    <Hinweis
      titel={ohneSchluessel ? 'Der KI Assistent ist noch nicht eingerichtet' : 'Die KI ist in der App deaktiviert'}
      text={
        ohneSchluessel
          ? istVerwalter
            ? 'Er braucht einen Schlüssel für ein Konto beim KI-Anbieter. Das dauert ein paar Minuten und ist nur einmal nötig.'
            : 'Das macht die Person, die den Haushalt verwaltet. Danach steht er auch dir offen.'
          : `${aus.text} Alles andere in der App funktioniert wie gewohnt.`
      }
    >
      {aus.meldung ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Meldung des Anbieters: {aus.meldung}
        </p>
      ) : null}
      {istVerwalter ? (
        <Button variant={ohneSchluessel ? 'primary' : 'secondary'} onClick={onSchluessel}>
          {ohneSchluessel ? 'Einrichten' : 'Zugang ändern'}
        </Button>
      ) : null}
      {ohneSchluessel ? null : (
        <Button variant="secondary" loading={pruefen.isPending} onClick={() => pruefen.mutate()}>
          Nochmals versuchen
        </Button>
      )}
    </Hinweis>
  )
}

/** Fragt nur nach, wenn dabei etwas verloren ginge. */
function NeuesGespraech({ stand, gesperrt }: { stand: KiStand; gesperrt: boolean }) {
  const neu = useKiNeu()
  const [nachfrage, setNachfrage] = useState(false)
  const offen = stand.aktionen.filter((aktion) => aktion.status === 'offen').length

  if (nachfrage && offen > 0) {
    return (
      <div className="flex flex-wrap items-center justify-end gap-x-2 text-sm">
        <span className="text-slate-500 dark:text-slate-400">
          {offen === 1 ? 'Ein Vorschlag geht' : `${offen} Vorschläge gehen`} verloren.
        </span>
        <button
          onClick={() => setNachfrage(false)}
          className="min-h-11 px-1 font-medium text-slate-600 dark:text-slate-300"
        >
          Behalten
        </button>
        <button
          onClick={() => neu.mutate(undefined, { onSettled: () => setNachfrage(false) })}
          disabled={neu.isPending}
          className="min-h-11 px-1 font-semibold text-red-600 dark:text-red-400"
        >
          Verwerfen
        </button>
      </div>
    )
  }

  return (
    <button
      onClick={() => (offen > 0 ? setNachfrage(true) : neu.mutate())}
      disabled={gesperrt || neu.isPending}
      className="min-h-11 text-sm font-medium text-brand-700 disabled:opacity-40 dark:text-brand-300"
    >
      Neues Gespräch
    </button>
  )
}
