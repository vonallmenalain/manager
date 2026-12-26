import {
  KI_AUFTRAG_PARAMETER,
  KI_FRAGE_OHNE_TEXT,
  type Bereich,
  type KiAus,
  type KiEintrag,
  type KiStand,
  type PublicUser,
} from '@manager/shared'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useSearchParams } from 'react-router-dom'

import { Button } from '../components/Button'
import { KiEingabe } from '../components/KiEingabe'
import { KiKarten } from '../components/KiKarte'
import { KiSchluessel } from '../components/KiSchluessel'
import { KiText } from '../components/KiText'
import { KiVorlesen } from '../components/KiVorlesen'
import { ZurSammlung } from '../components/ZurSammlung'
import { useLocalSetting } from '../lib/einstellungen'
import {
  kartenVon,
  useKiAuftrag,
  useKiFrage,
  useKiNeu,
  useKiPruefen,
  useKiStand,
  useKiZuhoeren,
} from '../lib/ki'
import { aendereSitzung, useKiSitzung } from '../lib/kiSitzung'

/**
 * Der KI Assistent: Fragen zu allem, was in der App steht, und Aufträge, die er
 * gleich selbst erledigt.
 *
 * Was er tut, steht als Karte unter seiner Antwort. Ob er dafür zuerst eine
 * Bestätigung braucht, bestimmt der Schalter „Direkt ausführen".
 *
 * Es gibt ihn zweimal, im Haushalt und in der DocBase: dieselbe Seite, aber ein
 * eigenes Gespräch, und jeder kennt nur, was in seiner App liegt. Das setzt der
 * Server durch – die Seite sagt ihm mit jeder Anfrage, in welcher sie steht.
 */
export function Ki({ user, bereich }: { user: PublicUser; bereich: Bereich }) {
  const query = useKiStand(bereich)
  const stand = query.data
  const { lauf, fehler, auftrag } = useKiSitzung()
  // Beide Apps liegen auf derselben Adresse und teilen sich den Speicher des Browsers.
  const [direkt, setDirekt] = useLocalSetting(
    bereich === 'docbase' ? 'docbase.ki.direkt' : 'ki.direkt',
    ['ein', 'aus'],
    'aus',
  )
  const [schluessel, setSchluessel] = useState(false)
  const [unten, setUnten] = useState(0)

  // Läuft schon eine Antwort, von der diese Seite nichts weiss? Nach dem
  // Neuladen etwa oder vom anderen Gerät aus gestellt.
  const { mutate: hoereZu, isPending: hoertZu } = useKiZuhoeren(bereich)
  const dazuschalten = stand?.laeuft === true && !lauf && !hoertZu
  useEffect(() => {
    if (dazuschalten) hoereZu()
  }, [dazuschalten, hoereZu])

  useAuftragHolen(bereich)
  const { mutate: frageStellen } = useKiFrage(bereich)
  // Während eine andere Antwort entsteht, nähme der Server ihn nicht an.
  const dran = stand && !stand.laeuft && !lauf && !hoertZu ? auftrag : null
  useEffect(() => {
    if (!dran) return
    aendereSitzung({ auftrag: null })
    // Den Schalter im Widget hat die Person zuletzt gesehen: Er gilt, und die Seite zieht nach.
    if (dran.direkt !== null) setDirekt(dran.direkt ? 'ein' : 'aus')
    frageStellen({ frage: dran.frage, direkt: dran.direkt ?? direkt === 'ein' })
  }, [dran, direkt, setDirekt, frageStellen])

  const leer = stand?.verlauf.length === 0 && !lauf
  const folge = useFolgen(stand !== undefined && !leer, [
    stand?.verlauf.length,
    lauf?.text,
    lauf?.aktionen.length,
    auftrag,
    fehler,
    unten,
  ])
  const frage = lauf?.frage
  useLayoutEffect(() => {
    if (frage !== undefined) folge()
  }, [frage, folge])

  const setHoehe = useCallback((hoehe: number) => setUnten(hoehe), [])
  // Unter dem Inhalt lässt die Hülle schon Platz – ohne Navigationsleiste genügt davon weniger.
  const platz = unten - (bereich === 'docbase' ? 80 : 24)

  return (
    <div className="space-y-4" style={{ paddingBottom: stand && !stand.aus ? platz : 0 }}>
      {bereich === 'docbase' ? <ZurSammlung /> : null}
      <div>
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">KI Assistent</h1>
          {stand && !leer ? (
            <NeuesGespraech bereich={bereich} stand={stand} gesperrt={lauf !== null} />
          ) : null}
        </div>
        {stand && !stand.aus ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {verbraucht(stand.verbrauch.prozent)}
          </p>
        ) : null}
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
          {stand.verlauf.map((eintrag) => (
            <Austausch key={eintrag.id} frage={eintrag.frage} dateien={eintrag.dateien}>
              {eintrag.antwort ? <KiText text={eintrag.antwort} /> : null}
              <KiKarten aktionen={kartenVon(stand, eintrag.aktionen)} gesperrt={lauf !== null} />
              {eintrag.fehler ? (
                <p className="text-sm text-red-600 dark:text-red-400">{eintrag.fehler}</p>
              ) : null}
              {eintrag.antwort ? <KiVorlesen text={eintrag.antwort} /> : null}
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

          {auftrag ? (
            <Austausch frage={auftrag.frage || KI_FRAGE_OHNE_TEXT} dateien={[]}>
              <p role="status" className="text-sm text-slate-500 dark:text-slate-400">
                Kommt gleich dran …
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
              bereich={bereich}
              aus={stand.aus}
              istVerwalter={user.isAdmin}
              onSchluessel={() => setSchluessel(true)}
            />
          ) : (
            <KiEingabe
              bereich={bereich}
              dateien={lauf ? [] : stand.dateien}
              direkt={direkt === 'ein'}
              onDirekt={(ein) => setDirekt(ein ? 'ein' : 'aus')}
              onHoehe={setHoehe}
            />
          )}
        </>
      )}

      {schluessel ? (
        <KiSchluessel
          bereich={bereich}
          hinterlegt={stand?.aus?.grund !== 'schluessel'}
          onClose={() => setSchluessel(false)}
        />
      ) : null}
    </div>
  )
}

/**
 * Das Android-Widget öffnet die Seite mit `?auftrag=…`. In der Adresse steht nur
 * die Kennung. Es gehört zum Manager: Sein Auftrag darf nicht in der DocBase landen.
 */
function useAuftragHolen(bereich: Bereich): void {
  const [suche, setSuche] = useSearchParams()
  const { mutateAsync } = useKiAuftrag()
  const id = bereich === 'manager' ? suche.get(KI_AUFTRAG_PARAMETER) : null
  const geholt = useRef<{ id: string; fertig: Promise<unknown> } | null>(null)
  useEffect(() => {
    if (!id) return
    if (geholt.current?.id !== id) {
      // Was dabei schiefgeht, steht in der Sitzung und damit auf der Seite.
      geholt.current = { id, fertig: mutateAsync(id).catch(() => undefined) }
    }
    // Wer inzwischen woanders ist, wird nicht zurückgeholt.
    let hier = true
    void geholt.current.fertig.then(() => {
      if (!hier) return
      setSuche(
        (alt) => {
          alt.delete(KI_AUFTRAG_PARAMETER)
          return alt
        },
        { replace: true },
      )
    })
    return () => {
      hier = false
    }
  }, [id, mutateAsync, setSuche])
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
  bereich,
  aus,
  istVerwalter,
  onSchluessel,
}: {
  bereich: Bereich
  aus: KiAus
  istVerwalter: boolean
  onSchluessel: () => void
}) {
  const pruefen = useKiPruefen(bereich)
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
function NeuesGespraech({
  bereich,
  stand,
  gesperrt,
}: {
  bereich: Bereich
  stand: KiStand
  gesperrt: boolean
}) {
  const neu = useKiNeu(bereich)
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
