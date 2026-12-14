import {
  angestellteInputSchema,
  AUSWEIS_LABELS,
  AUSWEISE,
  ausweisPflicht,
  EINSATZ_ART_LABELS,
  EINSATZ_ARTEN,
  formatAhvNummer,
  formatAmount,
  formatDate,
  formatIban,
  formatSatz,
  formatStunden,
  lohnsatzAm,
  lohnZeilen,
  monthName,
  naechstesJahr,
  parseAmountToCents,
  parseSatz,
  parseStunden,
  putzhilfeHinweise,
  putzhilfeJahre,
  saetzeFuerJahr,
  STANDARD_EINSATZZEITEN,
  STANDARD_PENSUM,
  STANDARD_TAETIGKEIT,
  vollerName,
  werteJahrAus,
  type Angestellte,
  type AngestellteInput,
  type Ausweis,
  type Einsatz,
  type EinsatzArt,
  type Hinweis,
  type Jahresauswertung,
  type MonatsEintrag,
  type PutzhilfeDaten,
  type SaetzeInput,
} from '@manager/shared'
import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Button } from '../components/Button'
import { Field } from '../components/Field'
import {
  Abschnitt,
  AbschnittKnopf,
  Abzeichen,
  Fehlerbalken,
  Kachel,
  LoeschKnopf,
  Zeile,
} from '../components/HausBausteine'
import { Modal, ModalCloseButton } from '../components/Modal'
import { ApiRequestError } from '../lib/api'
import { heuteIso } from '../lib/datum'
import {
  useAblegeJahr,
  useAblegeVertrag,
  useDeleteAngestellte,
  useDeleteEinsatz,
  useDeleteSaetze,
  useOeffneMonat,
  usePutzhilfe,
  useSaveAngestellte,
  useSaveArbeitgeber,
  useSaveBezahlt,
  useSaveEinsatz,
  useSaveJahr,
  useSaveSaetze,
  useSchliesseMonat,
} from '../lib/putzhilfe'

/**
 * Der Bereich Putzhilfe: eine Hausangestellte im Stundenlohn, abgerechnet im
 * vereinfachten Verfahren (VAVplus) der Ausgleichskasse des Kantons Bern.
 *
 * Erfasst werden nur die Einsätze. Alles andere rechnet die App: den Lohn des
 * Monats mit Ferienentschädigung und Abzügen, was die Arbeitgeberin dazu
 * bezahlt und was für die Rechnung der Ausgleichskasse beiseitezulegen ist.
 * Am Monatsende wird abgeschlossen – die Lohnabrechnung liegt dann als PDF in
 * den Dokumenten. Was ansteht, steht zuoberst.
 */

type Fenster =
  | null
  | { art: 'arbeitgeber' }
  | { art: 'person'; personId: string | null }
  | { art: 'monat'; month: number }
  | { art: 'einsatz'; einsatz: Einsatz }
  | { art: 'saetze'; year: number }
  | { art: 'jahr' }

/** Wer gerade angestellt ist – sonst die zuletzt Ausgetretene. */
function standardPerson(angestellte: Angestellte[], heute: string): Angestellte | null {
  return angestellte.find((p) => !p.austritt || p.austritt >= heute) ?? angestellte.at(-1) ?? null
}

function chf(cents: number): string {
  return `CHF ${formatAmount(cents)}`
}

export function Putzhilfe() {
  const query = usePutzhilfe()
  const heute = heuteIso()
  const [fenster, setFenster] = useState<Fenster>(null)
  const [gewaehlt, setGewaehlt] = useState<string | null>(null)
  const [wunschJahr, setJahr] = useState(() => Number(heute.slice(0, 4)))

  const daten = query.data
  const person = daten
    ? (daten.angestellte.find((p) => p.id === gewaehlt) ?? standardPerson(daten.angestellte, heute))
    : null
  const jahre = useMemo(
    () => (daten && person ? putzhilfeJahre(daten, person.id, heute) : []),
    [daten, person, heute],
  )
  // Vor dem Eintritt gibt es das laufende Jahr nicht – dann das erste Arbeitsjahr.
  const jahr = naechstesJahr(jahre, wunschJahr)

  const hinweise = useMemo(() => (daten ? putzhilfeHinweise(daten, heute) : []), [daten, heute])
  const auswertung = useMemo(
    () =>
      daten && person
        ? werteJahrAus({
            year: jahr,
            person,
            einsaetze: daten.einsaetze,
            abschluesse: daten.abschluesse,
            saetze: daten.saetze,
          })
        : null,
    [daten, person, jahr],
  )

  if (!daten) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Putzhilfe</h1>
        {query.error ? (
          <Fehlerbalken text={query.error.message} />
        ) : (
          <>
            <div className="h-28 animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-900" />
            <div className="h-64 animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-900" />
          </>
        )}
      </div>
    )
  }

  const oeffneZiel = (ziel: Hinweis['ziel']) => {
    switch (ziel.art) {
      case 'arbeitgeber':
        return setFenster({ art: 'arbeitgeber' })
      case 'person':
        if (ziel.personId) setGewaehlt(ziel.personId)
        return setFenster({ art: 'person', personId: ziel.personId })
      case 'vertrag':
        setGewaehlt(ziel.personId)
        return document.getElementById('putzhilfe-vertrag')?.scrollIntoView({ behavior: 'smooth' })
      case 'monat':
        setGewaehlt(ziel.personId)
        setJahr(ziel.year)
        return setFenster({ art: 'monat', month: ziel.month })
      case 'jahr':
        setGewaehlt(ziel.personId)
        setJahr(ziel.year)
        return setFenster({ art: 'jahr' })
      case 'saetze':
        setJahr(ziel.year)
        return setFenster({ art: 'saetze', year: ziel.year })
    }
  }

  const eingerichtet = Boolean(daten.arbeitgeber && person)

  return (
    <div className={`space-y-5 pb-4 transition-opacity ${query.isFetching ? 'opacity-60' : ''}`}>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Putzhilfe</h1>
        {eingerichtet && jahre.length > 1 ? <JahrWahl jahre={jahre} value={jahr} onChange={setJahr} /> : null}
      </div>

      {!eingerichtet ? (
        <Einrichtung
          daten={daten}
          onArbeitgeber={() => setFenster({ art: 'arbeitgeber' })}
          onPerson={() => setFenster({ art: 'person', personId: null })}
        />
      ) : null}

      {eingerichtet && hinweise.length > 0 ? <Hinweise hinweise={hinweise} onOpen={oeffneZiel} /> : null}

      {eingerichtet && person && auswertung ? (
        <>
          {daten.angestellte.length > 1 ? (
            <PersonWahl angestellte={daten.angestellte} value={person.id} onChange={setGewaehlt} />
          ) : null}

          <SchnellErfassung
            key={person.id}
            person={person}
            heute={heute}
            onErfasst={(datum) => setJahr(Number(datum.slice(0, 4)))}
          />

          <Monate
            auswertung={auswertung}
            onOpen={(month) => setFenster({ art: 'monat', month })}
          />

          <JahrAbschnitt
            auswertung={auswertung}
            daten={daten}
            person={person}
            onBearbeiten={() => setFenster({ art: 'jahr' })}
            onSaetze={() => setFenster({ art: 'saetze', year: jahr })}
          />

          <Stammdaten
            daten={daten}
            person={person}
            onArbeitgeber={() => setFenster({ art: 'arbeitgeber' })}
            onPerson={() => setFenster({ art: 'person', personId: person.id })}
            onNeuePerson={() => setFenster({ art: 'person', personId: null })}
          />
        </>
      ) : null}

      {fenster?.art === 'arbeitgeber' ? (
        <ArbeitgeberDialog daten={daten} onClose={() => setFenster(null)} />
      ) : null}
      {fenster?.art === 'person' ? (
        <PersonDialog
          daten={daten}
          person={daten.angestellte.find((p) => p.id === fenster.personId) ?? null}
          onClose={() => setFenster(null)}
        />
      ) : null}
      {fenster?.art === 'monat' && person && auswertung ? (
        <MonatDialog
          person={person}
          year={jahr}
          eintrag={auswertung.monate[fenster.month - 1] ?? null}
          month={fenster.month}
          heute={heute}
          arbeitgeberFehlt={!daten.arbeitgeber}
          onEinsatz={(einsatz) => setFenster({ art: 'einsatz', einsatz })}
          onClose={() => setFenster(null)}
        />
      ) : null}
      {fenster?.art === 'einsatz' ? (
        <EinsatzDialog
          einsatz={fenster.einsatz}
          gesperrt={daten.abschluesse.some(
            (a) =>
              a.angestellteId === fenster.einsatz.angestellteId &&
              a.year === Number(fenster.einsatz.datum.slice(0, 4)) &&
              a.month === Number(fenster.einsatz.datum.slice(5, 7)),
          )}
          onClose={() =>
            setFenster({ art: 'monat', month: Number(fenster.einsatz.datum.slice(5, 7)) })
          }
        />
      ) : null}
      {fenster?.art === 'saetze' ? (
        <SaetzeDialog daten={daten} year={fenster.year} onClose={() => setFenster(null)} />
      ) : null}
      {fenster?.art === 'jahr' ? (
        <JahrDialog daten={daten} year={jahr} onClose={() => setFenster(null)} />
      ) : null}
    </div>
  )
}

// ------------------------------------------------------------- Kopfzeilen

function JahrWahl({ jahre, value, onChange }: { jahre: number[]; value: number; onChange: (jahr: number) => void }) {
  return (
    <div className="-mx-1 flex max-w-[60%] gap-1 overflow-x-auto px-1">
      {jahre.map((jahr) => (
        <button
          key={jahr}
          onClick={() => onChange(jahr)}
          aria-pressed={value === jahr}
          className={`min-h-9 shrink-0 rounded-full px-3 text-sm font-semibold transition ${
            value === jahr
              ? 'bg-brand-800 text-white'
              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
          }`}
        >
          {jahr}
        </button>
      ))}
    </div>
  )
}

function PersonWahl({
  angestellte,
  value,
  onChange,
}: {
  angestellte: Angestellte[]
  value: string
  onChange: (id: string) => void
}) {
  return (
    <div className="flex gap-2 overflow-x-auto">
      {angestellte.map((p) => (
        <button
          key={p.id}
          onClick={() => onChange(p.id)}
          aria-pressed={value === p.id}
          className={`min-h-10 shrink-0 rounded-xl border px-3 text-sm font-semibold transition ${
            value === p.id
              ? 'border-brand-800 bg-brand-800 text-white'
              : 'border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-200'
          }`}
        >
          {vollerName(p)}
        </button>
      ))}
    </div>
  )
}

function Einrichtung({
  daten,
  onArbeitgeber,
  onPerson,
}: {
  daten: PutzhilfeDaten
  onArbeitgeber: () => void
  onPerson: () => void
}) {
  const schritte = [
    {
      fertig: Boolean(daten.arbeitgeber),
      titel: 'Arbeitgeberin',
      text: 'Name, Adresse und die Abrechnungsnummer der Ausgleichskasse.',
      aktion: onArbeitgeber,
    },
    {
      fertig: daten.angestellte.length > 0,
      titel: 'Putzhilfe',
      text: 'Name, AHV-Nummer, Ausweis, IBAN und Stundenlohn.',
      aktion: onPerson,
    },
  ]
  return (
    <Abschnitt
      titel="Einrichten"
      hinweis="Danach die Stunden erfassen und am Monatsende abschliessen – die Lohnabrechnung liegt dann als PDF in den Dokumenten."
    >
      <ol className="space-y-2">
        {schritte.map((schritt, i) => (
          <li key={schritt.titel}>
            <button
              type="button"
              onClick={schritt.aktion}
              className="flex w-full items-center gap-3 rounded-xl border border-slate-200 p-3 text-left transition active:bg-slate-50 dark:border-slate-800 dark:active:bg-slate-800"
            >
              <span
                className={`grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold ${
                  schritt.fertig
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
                    : 'bg-brand-800 text-white'
                }`}
              >
                {schritt.fertig ? '✓' : i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{schritt.titel}</span>
                <span className="block text-sm text-slate-500 dark:text-slate-400">{schritt.text}</span>
              </span>
              <span aria-hidden="true" className="text-slate-400">
                ›
              </span>
            </button>
          </li>
        ))}
      </ol>
    </Abschnitt>
  )
}

function Hinweise({ hinweise, onOpen }: { hinweise: Hinweis[]; onOpen: (ziel: Hinweis['ziel']) => void }) {
  const [alle, setAlle] = useState(false)
  const sichtbar = alle ? hinweise : hinweise.slice(0, 4)
  return (
    <section aria-label="Was ansteht" className="space-y-2">
      {sichtbar.map((hinweis) => (
        <button
          key={hinweis.key}
          type="button"
          onClick={() => onOpen(hinweis.ziel)}
          className={`flex w-full items-start gap-3 rounded-2xl p-3 text-left text-sm transition ${
            hinweis.ton === 'wichtig'
              ? 'bg-amber-50 text-amber-950 active:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-100'
              : 'bg-slate-100 text-slate-700 active:bg-slate-200 dark:bg-slate-900 dark:text-slate-200'
          }`}
        >
          <span aria-hidden="true" className="mt-0.5 shrink-0">
            {hinweis.ton === 'wichtig' ? '●' : '○'}
          </span>
          <span className="min-w-0 flex-1">{hinweis.text}</span>
          <span aria-hidden="true" className="shrink-0 opacity-60">
            ›
          </span>
        </button>
      ))}
      {hinweise.length > 4 ? (
        <button
          type="button"
          onClick={() => setAlle(!alle)}
          className="min-h-9 px-1 text-sm font-semibold text-brand-700 dark:text-brand-300"
        >
          {alle ? 'Weniger anzeigen' : `Alle ${hinweise.length} anzeigen`}
        </button>
      ) : null}
    </section>
  )
}

// ------------------------------------------------------------- Erfassen

function ArtWahl({ value, onChange }: { value: EinsatzArt; onChange: (art: EinsatzArt) => void }) {
  return (
    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Art des Einsatzes">
      {EINSATZ_ARTEN.map((art) => (
        <button
          key={art}
          type="button"
          onClick={() => onChange(art)}
          aria-pressed={value === art}
          className={`min-h-11 rounded-xl border px-2 text-sm font-semibold leading-tight transition ${
            value === art
              ? 'border-brand-800 bg-brand-800 text-white'
              : 'border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-200'
          }`}
        >
          {EINSATZ_ART_LABELS[art]}
        </button>
      ))}
    </div>
  )
}

const ART_ERKLAERUNG: Record<EinsatzArt, string> = {
  arbeit: '',
  ausfall:
    'Von uns erst am Einsatztag abgesagt: Die vereinbarte Zeit ist geschuldet (Art. 324 OR). ' +
    'Bis zum Vortag abgesagte Einsätze nicht eintragen.',
  krank: 'Krank gemeldet: Lohnfortzahlung nach NAV Hausdienst – die ausgefallene Zeit erfassen.',
}

/**
 * Das, wofür man den Bereich am häufigsten öffnet: einen Einsatz eintragen.
 * Datum und Dauer, mehr braucht es meistens nicht.
 */
function SchnellErfassung({
  person,
  heute,
  onErfasst,
}: {
  person: Angestellte
  heute: string
  /** Damit die Liste das Jahr des neuen Einsatzes zeigt. */
  onErfasst: (datum: string) => void
}) {
  const speichern = useSaveEinsatz()
  // Vor dem ersten Arbeitstag wäre „heute" ein Datum, an dem sie noch gar nicht angestellt ist.
  const [datum, setDatum] = useState(() => (heute < person.eintritt ? person.eintritt : heute))
  const [stunden, setStunden] = useState('')
  const [art, setArt] = useState<EinsatzArt>('arbeit')
  const [mehr, setMehr] = useState(false)
  const [spesen, setSpesen] = useState('')
  const [notiz, setNotiz] = useState('')
  const [lokal, setLokal] = useState<Record<string, string>>({})
  const [erfasst, setErfasst] = useState<string | null>(null)
  const fehler = speichern.error instanceof ApiRequestError ? speichern.error : null

  function submit(event: FormEvent) {
    event.preventDefault()
    const minuten = parseStunden(stunden)
    const spesenCents = spesen.trim() ? parseAmountToCents(spesen) : 0
    const fehlt: Record<string, string> = {}
    if (minuten === null) fehlt.stunden = 'Bitte die Dauer eingeben, z. B. 1.5 oder 1:30'
    if (!datum) fehlt.datum = 'Bitte ein Datum wählen'
    if (spesenCents === null || spesenCents < 0) fehlt.spesen = 'Bitte einen Betrag eingeben'
    setLokal(fehlt)
    setErfasst(null)
    if (Object.keys(fehlt).length > 0 || minuten === null || spesenCents === null) return

    speichern.mutate(
      {
        id: null,
        input: { angestellteId: person.id, datum, minuten, art, spesenCents, notiz: notiz.trim() },
      },
      {
        onSuccess: () => {
          setErfasst(`${formatStunden(minuten)} Std. am ${formatDate(datum)} erfasst.`)
          setStunden('')
          setSpesen('')
          setNotiz('')
          setArt('arbeit')
          onErfasst(datum)
        },
      },
    )
  }

  return (
    <Abschnitt titel="Stunden erfassen">
      {fehler ? <Fehlerbalken text={fehler.message} /> : null}
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Field
            label="Datum"
            type="date"
            value={datum}
            onChange={(event) => setDatum(event.target.value)}
            error={lokal.datum}
          />
          <Field
            label="Stunden"
            inputMode="decimal"
            placeholder="1.5"
            value={stunden}
            onChange={(event) => setStunden(event.target.value)}
            error={lokal.stunden ?? fehler?.fields.minuten}
          />
        </div>
        <ArtWahl value={art} onChange={setArt} />
        {ART_ERKLAERUNG[art] ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">{ART_ERKLAERUNG[art]}</p>
        ) : null}
        {mehr ? (
          <div className="grid grid-cols-2 gap-2">
            <Field
              label="Spesen in CHF"
              inputMode="decimal"
              value={spesen}
              onChange={(event) => setSpesen(event.target.value)}
              error={lokal.spesen}
            />
            <Field label="Bemerkung" value={notiz} onChange={(event) => setNotiz(event.target.value)} />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setMehr(true)}
            className="min-h-9 text-sm font-semibold text-brand-700 dark:text-brand-300"
          >
            + Spesen oder Bemerkung
          </button>
        )}
        <Button type="submit" loading={speichern.isPending}>
          Erfassen
        </Button>
        {erfasst ? (
          <p role="status" className="text-center text-sm text-emerald-700 dark:text-emerald-400">
            {erfasst}
          </p>
        ) : null}
      </form>
    </Abschnitt>
  )
}

// ---------------------------------------------------------------- Monate

function StatusAbzeichen({ eintrag }: { eintrag: MonatsEintrag }) {
  if (eintrag.status === 'bezahlt') return <Abzeichen ton="gut">bezahlt</Abzeichen>
  if (eintrag.status === 'abgeschlossen') return <Abzeichen>abgerechnet</Abzeichen>
  if (eintrag.status === 'offen') return <Abzeichen ton="hinweis">offen</Abzeichen>
  return null
}

function Monate({ auswertung, onOpen }: { auswertung: Jahresauswertung; onOpen: (month: number) => void }) {
  const zeilen = auswertung.monate.filter((eintrag) => eintrag.status !== 'leer')
  return (
    <Abschnitt
      titel={`Monate ${auswertung.year}`}
      hinweis={zeilen.length > 0 ? 'Antippen für die Abrechnung, zum Abschliessen und Bezahlen.' : undefined}
    >
      {zeilen.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">Für {auswertung.year} sind noch keine Einsätze erfasst.</p>
      ) : (
        <ul className="-mx-2 divide-y divide-slate-100 dark:divide-slate-800">
          {zeilen.map((eintrag) => (
            <li key={eintrag.month}>
              <button
                type="button"
                onClick={() => onOpen(eintrag.month)}
                className="flex min-h-14 w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition active:bg-slate-50 dark:active:bg-slate-800"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="font-semibold">{monthName(eintrag.month)}</span>
                    <StatusAbzeichen eintrag={eintrag} />
                    {eintrag.abweichend ? <Abzeichen ton="hinweis">seither geändert</Abzeichen> : null}
                  </span>
                  <span className="block text-sm text-slate-500 dark:text-slate-400">
                    {formatStunden(eintrag.abrechnung?.minuten ?? 0)} Std.
                  </span>
                </span>
                <span className="shrink-0 text-right font-semibold tabular-nums">
                  {formatAmount(eintrag.abrechnung?.auszahlungCents ?? 0)}
                </span>
                <span aria-hidden="true" className="text-slate-400">
                  ›
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Abschnitt>
  )
}

// ------------------------------------------------------------------- Jahr

function JahrAbschnitt({
  auswertung,
  daten,
  person,
  onBearbeiten,
  onSaetze,
}: {
  auswertung: Jahresauswertung
  daten: PutzhilfeDaten
  person: Angestellte
  onBearbeiten: () => void
  onSaetze: () => void
}) {
  const ablegen = useAblegeJahr()
  const [abgelegt, setAbgelegt] = useState<string | null>(null)
  const { year, summe, akb, saetze } = auswertung
  const jahrDaten = daten.jahre.find((entry) => entry.year === year)
  const leer = summe.minuten === 0

  const quelle =
    saetze.quelle === 'erfasst'
      ? 'selbst erfasst'
      : saetze.quelle === 'merkblatt'
        ? 'Merkblatt AKB'
        : `von ${saetze.ausJahr} übernommen`

  return (
    <Abschnitt
      titel={`Jahr ${year}`}
      hinweis="Im vereinfachten Verfahren rechnet die Ausgleichskasse einmal im Jahr ab: Lohnmeldung bis 30. Januar, danach kommt die Rechnung."
      aktion={<AbschnittKnopf onClick={onBearbeiten}>Bearbeiten</AbschnittKnopf>}
    >
      <div className="grid grid-cols-2 gap-2">
        <Kachel label="Bruttolohn" wert={formatAmount(summe.bruttoCents)} einheit="CHF" hinweis={`${formatStunden(summe.minuten)} Stunden`} />
        <Kachel label="Ausbezahlt" wert={formatAmount(summe.auszahlungCents)} einheit="CHF" hinweis="nach Abzügen, mit Spesen" />
        <Kachel
          label="Rechnung AKB, erwartet"
          wert={formatAmount(akb.totalCents)}
          einheit="CHF"
          hinweis={`beiseitegelegt: ${formatAmount(summe.rueckstellungCents)}`}
        />
        <Kachel
          label="Kosten total"
          wert={formatAmount(summe.bruttoCents + summe.spesenCents + summe.arbeitgeberCents)}
          einheit="CHF"
          hinweis="Lohn, Spesen und Beiträge"
        />
      </div>

      <dl className="mt-4 space-y-1.5 text-sm">
        <Zeile
          label="Lohnmeldung"
          value={jahrDaten?.gemeldetAm ? `gemeldet ${formatDate(jahrDaten.gemeldetAm)}` : `bis 30.01.${year + 1}`}
        />
        <Zeile
          label="Rechnung AKB"
          value={
            jahrDaten?.rechnungCents != null
              ? `${formatAmount(jahrDaten.rechnungCents)}${jahrDaten.rechnungBezahltAm ? ', bezahlt' : ', offen'}`
              : 'noch nicht da'
          }
        />
        <Zeile
          label={
            <button type="button" onClick={onSaetze} className="font-normal text-brand-700 underline-offset-2 hover:underline dark:text-brand-300">
              Sätze {year}
            </button>
          }
          value={quelle}
        />
      </dl>

      {!leer ? (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Link
            to={`/putzhilfe/druck?art=jahr&person=${person.id}&jahr=${year}`}
            className="inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-300 px-3 text-sm font-semibold dark:border-slate-700"
          >
            Druckansicht
          </Link>
          <Button
            variant="secondary"
            className="text-sm"
            loading={ablegen.isPending}
            onClick={() =>
              ablegen.mutate(
                { year, angestellteId: person.id },
                { onSuccess: (antwort) => setAbgelegt(antwort.documentId) },
              )
            }
          >
            Als PDF ablegen
          </Button>
        </div>
      ) : null}
      {ablegen.error ? <p className="mt-2 text-sm text-red-600">{ablegen.error.message}</p> : null}
      {abgelegt ? (
        <p role="status" className="mt-2 text-sm text-emerald-700 dark:text-emerald-400">
          Die Jahresabrechnung liegt in den <Link className="underline" to={`/dokumente/${abgelegt}`}>Dokumenten</Link>.
        </p>
      ) : null}
    </Abschnitt>
  )
}

// ------------------------------------------------------------- Stammdaten

function Stammdaten({
  daten,
  person,
  onArbeitgeber,
  onPerson,
  onNeuePerson,
}: {
  daten: PutzhilfeDaten
  person: Angestellte
  onArbeitgeber: () => void
  onPerson: () => void
  onNeuePerson: () => void
}) {
  const ablegen = useAblegeVertrag()
  const [abgelegt, setAbgelegt] = useState<{ id: string; schon: boolean } | null>(null)
  const satz = lohnsatzAm(person.lohnsaetze, heuteIso())
  const ag = daten.arbeitgeber

  return (
    <>
      <Abschnitt titel="Putzhilfe" aktion={<AbschnittKnopf onClick={onPerson}>Bearbeiten</AbschnittKnopf>}>
        <p className="font-semibold">{vollerName(person)}</p>
        <dl className="mt-2 space-y-1.5 text-sm">
          <Zeile label="AHV-Nummer" value={person.ahvNummer ? formatAhvNummer(person.ahvNummer) : '–'} />
          <Zeile label="Ausweis" value={AUSWEIS_LABELS[person.ausweis]} />
          <Zeile
            label="Stundenlohn"
            value={satz ? `${formatAmount(satz.betragCents)} ${satz.inklFerien ? 'inkl.' : 'zzgl.'} Ferien` : '–'}
          />
          <Zeile label="Eintritt" value={formatDate(person.eintritt)} />
          {person.austritt ? <Zeile label="Austritt" value={formatDate(person.austritt)} /> : null}
          <Zeile label="IBAN" value={person.iban ? formatIban(person.iban) : '–'} />
        </dl>
        <button
          type="button"
          onClick={onNeuePerson}
          className="mt-3 min-h-9 text-sm font-semibold text-brand-700 dark:text-brand-300"
        >
          + Weitere Person erfassen
        </button>
      </Abschnitt>

      <section id="putzhilfe-vertrag" className="scroll-mt-20">
        <Abschnitt
          titel="Arbeitsvertrag"
          hinweis="Nach dem Normalarbeitsvertrag Hausdienst des Kantons Bern, mit den Angaben von oben. Zweimal ausdrucken, beide unterschreiben, und den NAV Hausdienst (BSG 222.153.22) als Kopie mitgeben."
        >
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {person.vertragDocumentId ? (
              <>
                Abgelegt –{' '}
                <Link className="font-semibold text-brand-700 underline dark:text-brand-300" to={`/dokumente/${person.vertragDocumentId}`}>
                  in den Dokumenten öffnen
                </Link>
                . Nach einer Änderung neu ablegen.
              </>
            ) : (
              'Noch nicht erstellt.'
            )}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Link
              to={`/putzhilfe/druck?art=vertrag&person=${person.id}`}
              className="inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-300 px-3 text-sm font-semibold dark:border-slate-700"
            >
              Druckansicht
            </Link>
            <Button
              variant="secondary"
              className="text-sm"
              loading={ablegen.isPending}
              onClick={() =>
                ablegen.mutate(person.id, {
                  onSuccess: (antwort) => setAbgelegt({ id: antwort.documentId, schon: antwort.bereitsAbgelegt }),
                })
              }
            >
              Als PDF ablegen
            </Button>
          </div>
          {ablegen.error ? <p className="mt-2 text-sm text-red-600">{ablegen.error.message}</p> : null}
          {abgelegt ? (
            <p role="status" className="mt-2 text-sm text-emerald-700 dark:text-emerald-400">
              {abgelegt.schon ? 'Dieser Stand lag schon in den Dokumenten.' : 'Abgelegt als „pendent", bis er unterschrieben ist.'}{' '}
              <Link className="underline" to={`/dokumente/${abgelegt.id}`}>
                Öffnen
              </Link>
            </p>
          ) : null}
        </Abschnitt>
      </section>

      <Abschnitt titel="Arbeitgeberin" aktion={<AbschnittKnopf onClick={onArbeitgeber}>Bearbeiten</AbschnittKnopf>}>
        {ag ? (
          <dl className="space-y-1.5 text-sm">
            <Zeile label="Name" value={ag.name} />
            {ag.plzOrt ? <Zeile label="Ort" value={ag.plzOrt} /> : null}
            <Zeile label="Abrechnungsnr. AKB" value={ag.abrechnungsnummer || '–'} />
          </dl>
        ) : (
          <p className="text-sm text-slate-500">Noch nicht erfasst.</p>
        )}
      </Abschnitt>
    </>
  )
}

// ---------------------------------------------------------------- Fenster

function Dialogfenster({
  titel,
  onClose,
  footer,
  children,
}: {
  titel: string
  onClose: () => void
  footer?: ReactNode
  children: ReactNode
}) {
  return (
    <Modal
      onClose={onClose}
      label={titel}
      header={
        <>
          <p className="px-2 text-sm font-semibold">{titel}</p>
          <ModalCloseButton onClick={onClose} label="Schliessen" />
        </>
      }
      footer={footer}
    >
      {children}
    </Modal>
  )
}

const eingabeKlasse =
  'w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-500/40 dark:border-slate-700 dark:bg-slate-900'

/** Beschriftung für Auswahl und Textfeld – wie Field, für die Elemente, die Field nicht kennt. */
function Beschriftet({
  label,
  hint,
  id,
  children,
}: {
  label: string
  hint?: string
  id: string
  children: ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700 dark:text-slate-300">
        {label}
      </label>
      {children}
      {hint ? <p className="text-sm text-slate-500 dark:text-slate-400">{hint}</p> : null}
    </div>
  )
}

/** Eine Reihe Knöpfe unter einem gemeinsamen Titel – kein <label>, sonst löste es den ersten Knopf aus. */
function Gruppe({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="space-y-1.5">
      <p id={id} className="text-sm font-medium text-slate-700 dark:text-slate-300">
        {label}
      </p>
      {children}
      {hint ? <p className="text-sm text-slate-500 dark:text-slate-400">{hint}</p> : null}
    </div>
  )
}

function Zwischentitel({ children }: { children: ReactNode }) {
  return (
    <h3 className="pt-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{children}</h3>
  )
}

function Formularknoepfe({ onClose, loading }: { onClose: () => void; loading: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-2 pt-2">
      <Button type="button" variant="secondary" onClick={onClose}>
        Abbrechen
      </Button>
      <Button type="submit" loading={loading}>
        Speichern
      </Button>
    </div>
  )
}

/** Was der Server zu einzelnen Feldern meldet. */
function serverFelder(error: unknown): Record<string, string> {
  return error instanceof ApiRequestError ? error.fields : {}
}

function serverMeldung(error: unknown): string | null {
  if (!(error instanceof ApiRequestError)) return error instanceof Error ? error.message : null
  return Object.keys(error.fields).length > 0 ? null : error.message
}

function ArbeitgeberDialog({ daten, onClose }: { daten: PutzhilfeDaten; onClose: () => void }) {
  const speichern = useSaveArbeitgeber()
  const ag = daten.arbeitgeber
  const [form, setForm] = useState({
    name: ag?.name ?? '',
    strasse: ag?.strasse ?? '',
    plzOrt: ag?.plzOrt ?? '',
    telefon: ag?.telefon ?? '',
    email: ag?.email ?? '',
    abrechnungsnummer: ag?.abrechnungsnummer ?? '',
  })
  const [lokal, setLokal] = useState<Record<string, string>>({})
  const felder = serverFelder(speichern.error)
  const meldung = serverMeldung(speichern.error)

  const feld = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }),
    error: lokal[key] ?? felder[key],
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!form.name.trim()) {
      setLokal({ name: 'Bitte den Namen eingeben' })
      return
    }
    setLokal({})
    speichern.mutate(form, { onSuccess: onClose })
  }

  return (
    <Dialogfenster titel="Arbeitgeberin" onClose={onClose}>
      {meldung ? <Fehlerbalken text={meldung} /> : null}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name" autoComplete="name" {...feld('name')} />
        <Field label="Strasse und Nummer" autoComplete="street-address" {...feld('strasse')} />
        <Field label="PLZ und Ort" placeholder="3000 Bern" {...feld('plzOrt')} />
        <div className="grid grid-cols-2 gap-2">
          <Field label="Telefon" type="tel" autoComplete="tel" {...feld('telefon')} />
          <Field label="E-Mail" type="email" autoComplete="email" {...feld('email')} />
        </div>
        <Field
          label="Abrechnungsnummer AKB"
          hint="Steht auf der Bestätigung der Anmeldung zum vereinfachten Verfahren."
          {...feld('abrechnungsnummer')}
        />
        <Formularknoepfe onClose={onClose} loading={speichern.isPending} />
      </form>
    </Dialogfenster>
  )
}

interface LohnsatzFormular {
  gueltigAb: string
  betrag: string
  inklFerien: boolean
}

/** Die Angaben zur Putzhilfe – alles, was auf Abrechnung und Vertrag steht. */
function PersonDialog({
  daten,
  person,
  onClose,
}: {
  daten: PutzhilfeDaten
  person: Angestellte | null
  onClose: () => void
}) {
  const speichern = useSaveAngestellte()
  const loeschen = useDeleteAngestellte()
  const [sicher, setSicher] = useState(false)
  const ids = { ausweis: useId(), taetigkeit: useId(), probezeit: useId(), notiz: useId() }
  const abgerechnet = person ? daten.abschluesse.some((a) => a.angestellteId === person.id) : false

  const [form, setForm] = useState(() => ({
    vorname: person?.vorname ?? '',
    nachname: person?.nachname ?? '',
    strasse: person?.strasse ?? '',
    plzOrt: person?.plzOrt ?? '',
    geburtsdatum: person?.geburtsdatum ?? '',
    ahvNummer: person?.ahvNummer ? formatAhvNummer(person.ahvNummer) : '',
    nationalitaet: person?.nationalitaet ?? '',
    ausweis: (person?.ausweis ?? 'CH') as Ausweis,
    ausweisGueltigBis: person?.ausweisGueltigBis ?? '',
    bewilligungGemeldetAm: person?.bewilligungGemeldetAm ?? '',
    iban: person?.iban ? formatIban(person.iban) : '',
    telefon: person?.telefon ?? '',
    email: person?.email ?? '',
    eintritt: person?.eintritt ?? '',
    austritt: person?.austritt ?? '',
    ferienWochen: person?.ferienWochen ?? 4,
    nbuPflichtig: person?.nbuPflichtig ?? false,
    taetigkeit: person?.taetigkeit ?? STANDARD_TAETIGKEIT,
    pensum: person?.pensum ?? STANDARD_PENSUM,
    einsatzzeiten: person?.einsatzzeiten ?? STANDARD_EINSATZZEITEN,
    probezeitMonate: person?.probezeitMonate ?? 1,
    notiz: person?.notiz ?? '',
  }))
  const [lohnsaetze, setLohnsaetze] = useState<LohnsatzFormular[]>(() =>
    person && person.lohnsaetze.length > 0
      ? person.lohnsaetze.map((satz) => ({
          gueltigAb: satz.gueltigAb,
          betrag: formatAmount(satz.betragCents),
          inklFerien: satz.inklFerien,
        }))
      : [{ gueltigAb: '', betrag: '', inklFerien: false }],
  )
  const [lokal, setLokal] = useState<Record<string, string>>({})
  const felder = serverFelder(speichern.error)
  const meldungServer = serverMeldung(speichern.error ?? loeschen.error)
  const meldung = (key: string) => lokal[key] ?? felder[key]

  const text = (key: Exclude<keyof typeof form, 'ausweis' | 'ferienWochen' | 'nbuPflichtig' | 'probezeitMonate'>) => ({
    value: form[key],
    onChange: (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }),
    error: meldung(key),
  })

  const pflicht = ausweisPflicht(form.ausweis)

  function submit(event: FormEvent) {
    event.preventDefault()
    const fehlt: Record<string, string> = {}
    const saetze = lohnsaetze.map((satz, i) => {
      const betragCents = parseAmountToCents(satz.betrag)
      if (betragCents === null || betragCents <= 0) fehlt[`lohnsaetze.${i}.betragCents`] = 'Bitte einen Stundenlohn eingeben'
      // Der erste Satz gilt ab dem Eintritt; jeder weitere ab seinem Datum.
      const gueltigAb = i === 0 ? form.eintritt || satz.gueltigAb : satz.gueltigAb
      if (i > 0 && !gueltigAb) fehlt[`lohnsaetze.${i}.gueltigAb`] = 'Ab wann gilt der neue Lohn?'
      return { gueltigAb, betragCents: betragCents ?? 0, inklFerien: satz.inklFerien }
    })
    const input: AngestellteInput = {
      ...form,
      geburtsdatum: form.geburtsdatum || null,
      ausweisGueltigBis: form.ausweis === 'CH' ? null : form.ausweisGueltigBis || null,
      bewilligungGemeldetAm: pflicht ? form.bewilligungGemeldetAm || null : null,
      austritt: form.austritt || null,
      lohnsaetze: saetze,
    }
    const geprueft = angestellteInputSchema.safeParse(input)
    if (!geprueft.success) {
      for (const issue of geprueft.error.issues) {
        const key = issue.path.join('.')
        fehlt[key] ??= issue.message
      }
    }
    if (!form.eintritt) fehlt.eintritt = 'Ab wann ist sie angestellt?'
    setLokal(fehlt)
    if (Object.keys(fehlt).length > 0 || !geprueft.success) return

    speichern.mutate({ id: person?.id ?? null, input: geprueft.data }, { onSuccess: onClose })
  }

  return (
    <Dialogfenster
      titel={person ? vollerName(person) : 'Putzhilfe erfassen'}
      onClose={onClose}
      footer={
        person && !abgerechnet ? (
          <div className="grid grid-cols-2 gap-2">
            {sicher ? (
              <>
                <Button variant="secondary" onClick={() => setSicher(false)}>
                  Behalten
                </Button>
                <LoeschKnopf disabled={loeschen.isPending} onClick={() => loeschen.mutate(person.id, { onSuccess: onClose })}>
                  Wirklich löschen
                </LoeschKnopf>
              </>
            ) : (
              <LoeschKnopf onClick={() => setSicher(true)}>Löschen</LoeschKnopf>
            )}
          </div>
        ) : undefined
      }
    >
      {sicher ? (
        <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          Mit der Person gehen alle ihre erfassten Einsätze.
        </p>
      ) : null}
      {meldungServer ? <Fehlerbalken text={meldungServer} /> : null}

      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Vorname" autoComplete="off" {...text('vorname')} />
          <Field label="Nachname" autoComplete="off" {...text('nachname')} />
        </div>
        <Field label="Strasse und Nummer" autoComplete="off" {...text('strasse')} />
        <Field label="PLZ und Ort" autoComplete="off" {...text('plzOrt')} />
        <div className="grid grid-cols-2 gap-2">
          <Field label="Geburtsdatum" type="date" {...text('geburtsdatum')} />
          <Field label="Nationalität" {...text('nationalitaet')} />
        </div>
        <Field
          label="AHV-Nummer"
          inputMode="numeric"
          placeholder="756.1234.5678.90"
          hint="Steht auf der Krankenkassenkarte."
          {...text('ahvNummer')}
        />

        <Beschriftet label="Ausweis" id={ids.ausweis}>
          <select
            id={ids.ausweis}
            value={form.ausweis}
            onChange={(event) => setForm({ ...form, ausweis: event.target.value as Ausweis })}
            className={eingabeKlasse}
          >
            {AUSWEISE.map((ausweis) => (
              <option key={ausweis} value={ausweis}>
                {AUSWEIS_LABELS[ausweis]}
              </option>
            ))}
          </select>
        </Beschriftet>
        {form.ausweis !== 'CH' ? (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Ausweis gültig bis" type="date" {...text('ausweisGueltigBis')} />
            {pflicht ? (
              <Field
                label={pflicht === 'meldung' ? 'Gemeldet am' : 'Bewilligt am'}
                type="date"
                {...text('bewilligungGemeldetAm')}
              />
            ) : null}
          </div>
        ) : null}
        {pflicht === 'meldung' ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Bei Ausweis S und F meldet die Arbeitgeberin die Stelle vor dem ersten Arbeitstag – online
            über EasyGov.swiss. Eine Unterschrift der Angestellten genügt dafür nicht.
          </p>
        ) : null}

        <Field label="IBAN für die Lohnzahlung" autoComplete="off" placeholder="CH93 0076 2011 6238 5295 7" {...text('iban')} />
        <div className="grid grid-cols-2 gap-2">
          <Field label="Telefon" type="tel" autoComplete="off" {...text('telefon')} />
          <Field label="E-Mail" type="email" autoComplete="off" {...text('email')} />
        </div>

        <Zwischentitel>Anstellung</Zwischentitel>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Eintritt" type="date" {...text('eintritt')} />
          <Field label="Austritt" type="date" {...text('austritt')} />
        </div>

        {lohnsaetze.map((satz, i) => (
          <div key={i} className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <div className={i > 0 ? 'grid grid-cols-2 gap-2' : ''}>
              <Field
                label={i === 0 ? 'Stundenlohn brutto, CHF' : 'Neuer Stundenlohn, CHF'}
                inputMode="decimal"
                value={satz.betrag}
                onChange={(event) =>
                  setLohnsaetze(lohnsaetze.map((s, j) => (j === i ? { ...s, betrag: event.target.value } : s)))
                }
                error={meldung(`lohnsaetze.${i}.betragCents`)}
              />
              {i > 0 ? (
                <Field
                  label="Gilt ab"
                  type="date"
                  value={satz.gueltigAb}
                  onChange={(event) =>
                    setLohnsaetze(lohnsaetze.map((s, j) => (j === i ? { ...s, gueltigAb: event.target.value } : s)))
                  }
                  error={meldung(`lohnsaetze.${i}.gueltigAb`)}
                />
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[false, true].map((inkl) => (
                <button
                  key={String(inkl)}
                  type="button"
                  onClick={() => setLohnsaetze(lohnsaetze.map((s, j) => (j === i ? { ...s, inklFerien: inkl } : s)))}
                  aria-pressed={satz.inklFerien === inkl}
                  className={`min-h-11 rounded-xl border px-2 text-sm font-semibold transition ${
                    satz.inklFerien === inkl
                      ? 'border-brand-800 bg-brand-800 text-white'
                      : 'border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-200'
                  }`}
                >
                  {inkl ? 'inkl. Ferien' : 'zzgl. Ferien'}
                </button>
              ))}
            </div>
            {i > 0 ? (
              <button
                type="button"
                onClick={() => setLohnsaetze(lohnsaetze.filter((_, j) => j !== i))}
                className="min-h-9 text-sm font-semibold text-red-600 dark:text-red-400"
              >
                Entfernen
              </button>
            ) : null}
          </div>
        ))}
        {meldung('lohnsaetze') ? <p className="text-sm text-red-600">{meldung('lohnsaetze')}</p> : null}
        <button
          type="button"
          onClick={() => setLohnsaetze([...lohnsaetze, { gueltigAb: '', betrag: '', inklFerien: lohnsaetze[0]?.inklFerien ?? false }])}
          className="min-h-9 text-sm font-semibold text-brand-700 dark:text-brand-300"
        >
          + Lohnerhöhung erfassen
        </button>

        <Gruppe label="Ferien" hint="4 Wochen ab 20 Jahren, 5 bis 20 und ab 50 (NAV Hausdienst, Art. 21).">
          <div className="grid grid-cols-3 gap-2">
            {[4, 5, 6].map((wochen) => (
              <button
                key={wochen}
                type="button"
                onClick={() => setForm({ ...form, ferienWochen: wochen })}
                aria-pressed={form.ferienWochen === wochen}
                className={`min-h-11 rounded-xl border text-sm font-semibold transition ${
                  form.ferienWochen === wochen
                    ? 'border-brand-800 bg-brand-800 text-white'
                    : 'border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-200'
                }`}
              >
                {wochen} Wochen
              </button>
            ))}
          </div>
        </Gruppe>

        <label className="flex min-h-12 items-start gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
          <input
            type="checkbox"
            checked={form.nbuPflichtig}
            onChange={(event) => setForm({ ...form, nbuPflichtig: event.target.checked })}
            className="mt-0.5 size-5 shrink-0 accent-brand-700"
          />
          <span className="text-sm">
            <span className="block font-medium">Mindestens 8 Stunden pro Woche</span>
            <span className="block text-slate-500 dark:text-slate-400">
              Dann ist sie auch gegen Nichtberufsunfälle versichert, und die Prämie geht vom Lohn ab.
            </span>
          </span>
        </label>

        <Zwischentitel>Für den Arbeitsvertrag</Zwischentitel>
        <Beschriftet label="Tätigkeit" id={ids.taetigkeit}>
          <textarea
            id={ids.taetigkeit}
            rows={4}
            value={form.taetigkeit}
            onChange={(event) => setForm({ ...form, taetigkeit: event.target.value })}
            className={eingabeKlasse}
          />
        </Beschriftet>
        <Field
          label="Pensum (Richtwert)"
          hint={'Ohne Anspruch auf Stunden. Im Vertrag: „Als Richtwert ist ein Pensum von … vorgesehen".'}
          {...text('pensum')}
        />
        <Field
          label="Übliche Einsatzzeit (freiwillig)"
          hint={'Z. B. „am Dienstagmorgen von 9 bis 11 Uhr". Im Vertrag: „…, in der Regel …".'}
          {...text('einsatzzeiten')}
        />
        <Beschriftet label="Probezeit" id={ids.probezeit}>
          <select
            id={ids.probezeit}
            value={form.probezeitMonate}
            onChange={(event) => setForm({ ...form, probezeitMonate: Number(event.target.value) })}
            className={eingabeKlasse}
          >
            <option value={0}>Keine</option>
            <option value={1}>1 Monat (NAV)</option>
            <option value={2}>2 Monate</option>
            <option value={3}>3 Monate</option>
          </select>
        </Beschriftet>
        <Beschriftet label="Notiz (nur hier sichtbar)" id={ids.notiz}>
          <textarea
            id={ids.notiz}
            rows={2}
            value={form.notiz}
            onChange={(event) => setForm({ ...form, notiz: event.target.value })}
            className={eingabeKlasse}
          />
        </Beschriftet>

        {abgerechnet ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Abgeschlossene Monate behalten die Angaben von damals. Wer nicht mehr kommt, bekommt ein
            Austrittsdatum.
          </p>
        ) : null}
        <Formularknoepfe onClose={onClose} loading={speichern.isPending} />
      </form>
    </Dialogfenster>
  )
}

/** Ein Monat: die Einsätze, der Lohn und was damit zu tun ist. */
function MonatDialog({
  person,
  year,
  month,
  eintrag,
  heute,
  arbeitgeberFehlt,
  onEinsatz,
  onClose,
}: {
  person: Angestellte
  year: number
  month: number
  eintrag: MonatsEintrag | null
  heute: string
  arbeitgeberFehlt: boolean
  onEinsatz: (einsatz: Einsatz) => void
  onClose: () => void
}) {
  const query = usePutzhilfe()
  const schliessen = useSchliesseMonat()
  const oeffnen = useOeffneMonat()
  const bezahlt = useSaveBezahlt()
  const [abgelegt, setAbgelegt] = useState<string | null>(null)
  const [wiederOeffnen, setWiederOeffnen] = useState(false)
  const [zahltag, setZahltag] = useState(heute)

  const titel = `Lohn ${monthName(month)} ${year}`
  const a = eintrag?.abrechnung ?? null
  const abschluss = eintrag?.abschluss ?? null
  const offen = eintrag?.status === 'offen'
  const fehler = schliessen.error ?? oeffnen.error ?? bezahlt.error

  // Die Einsätze mit ihrer Kennung – die Abrechnung hält nur Datum und Dauer fest.
  const einsaetze = (query.data?.einsaetze ?? []).filter(
    (e) => e.angestellteId === person.id && e.datum.startsWith(`${year}-${String(month).padStart(2, '0')}`),
  )

  if (!a) {
    return (
      <Dialogfenster titel={titel} onClose={onClose}>
        <p className="text-sm text-slate-600 dark:text-slate-300">In diesem Monat ist nichts erfasst.</p>
      </Dialogfenster>
    )
  }

  const druck = `/putzhilfe/druck?art=lohn&person=${person.id}&jahr=${year}&monat=${month}`

  return (
    <Dialogfenster titel={titel} onClose={onClose}>
      {fehler ? <Fehlerbalken text={fehler.message} /> : null}

      <div className="mb-4 flex items-center gap-2">
        {eintrag ? <StatusAbzeichen eintrag={eintrag} /> : null}
        {eintrag?.abweichend ? (
          <Abzeichen ton="hinweis">Einsätze seither geändert – zum Korrigieren wieder öffnen</Abzeichen>
        ) : null}
      </div>

      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Einsätze</h3>
      <ul className="-mx-2 mb-4 divide-y divide-slate-100 dark:divide-slate-800">
        {offen
          ? einsaetze.map((einsatz) => (
              <li key={einsatz.id}>
                <button
                  type="button"
                  onClick={() => onEinsatz(einsatz)}
                  className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-left text-sm active:bg-slate-50 dark:active:bg-slate-800"
                >
                  <EinsatzText datum={einsatz.datum} art={einsatz.art} notiz={einsatz.notiz} spesenCents={einsatz.spesenCents} />
                  <span className="shrink-0 font-semibold tabular-nums">{formatStunden(einsatz.minuten)} Std.</span>
                  <span aria-hidden="true" className="text-slate-400">
                    ›
                  </span>
                </button>
              </li>
            ))
          : a.einsaetze.map((einsatz, i) => (
              <li key={i} className="flex min-h-11 items-center gap-3 px-2 text-sm">
                <EinsatzText datum={einsatz.datum} art={einsatz.art} notiz={einsatz.notiz} spesenCents={einsatz.spesenCents} />
                <span className="shrink-0 font-semibold tabular-nums">{formatStunden(einsatz.minuten)} Std.</span>
              </li>
            ))}
      </ul>

      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Lohn</h3>
      <table className="mb-3 w-full text-sm tabular-nums">
        <tbody>
          {lohnZeilen(a).map((zeile, i) => (
            <tr
              key={i}
              className={`${zeile.linie ? 'border-t border-slate-200 dark:border-slate-700' : ''} ${
                zeile.stil === 'stark' ? 'font-semibold' : zeile.stil === 'gedaempft' ? 'text-slate-400' : ''
              }`}
            >
              <td className="py-1 pr-2">{zeile.zellen[0]}</td>
              <td className="whitespace-nowrap py-1 pr-2 text-right text-slate-500 dark:text-slate-400">
                {zeile.zellen[1]}
              </td>
              <td className="whitespace-nowrap py-1 text-right">{zeile.zellen[2]}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <details className="mb-4 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800/60">
        <summary className="cursor-pointer font-medium">
          Für die Ausgleichskasse beiseitelegen: {chf(a.rueckstellungCents)}
        </summary>
        <p className="mt-2 text-slate-500 dark:text-slate-400">
          Die Abzüge oben und die Beiträge der Arbeitgeberin – die AKB stellt sie einmal im Jahr in Rechnung.
        </p>
        <dl className="mt-2 space-y-1">
          {a.arbeitgeber.map((posten) => (
            <Zeile
              key={posten.key}
              label={`${posten.label} ${posten.millipercent !== null ? `${formatSatz(posten.millipercent)} %` : ''}`}
              value={formatAmount(posten.cents)}
            />
          ))}
          <Zeile label="Beiträge Arbeitgeberin" value={formatAmount(a.arbeitgeberCents)} stark />
        </dl>
      </details>

      {!offen && abschluss ? (
        <div className="mb-4 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800">
          <p className="font-medium">Überweisung</p>
          <dl className="mt-1 space-y-1">
            <Zeile label="Betrag" value={chf(a.auszahlungCents)} stark />
            <Zeile label="An" value={abschluss.person.iban || '– IBAN fehlt –'} />
            <Zeile label="Mitteilung" value={`Lohn ${monthName(month)} ${year}`} />
          </dl>
        </div>
      ) : null}

      <div className="space-y-2">
        {offen ? (
          <>
            {arbeitgeberFehlt ? (
              <p className="text-sm text-amber-700">Zum Abschliessen zuerst die Arbeitgeberin erfassen.</p>
            ) : null}
            <Button
              loading={schliessen.isPending}
              disabled={arbeitgeberFehlt}
              onClick={() =>
                schliessen.mutate(
                  { angestellteId: person.id, year, month },
                  { onSuccess: (antwort) => setAbgelegt(antwort.documentId) },
                )
              }
            >
              Abschliessen und ablegen
            </Button>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Hält die Abrechnung fest und legt sie als PDF in die Dokumente – erledigt, Kategorie
              „Putzhilfe".
            </p>
          </>
        ) : null}

        {abgelegt ? (
          <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
            Abgeschlossen. Die Lohnabrechnung liegt in den{' '}
            <Link className="underline" to={`/dokumente/${abgelegt}`}>
              Dokumenten
            </Link>
            .
          </p>
        ) : null}

        {abschluss && !abschluss.bezahltAm ? (
          <div className="grid grid-cols-[1fr_auto] items-end gap-2">
            <Field label="Bezahlt am" type="date" value={zahltag} onChange={(event) => setZahltag(event.target.value)} />
            <Button
              className="w-auto"
              loading={bezahlt.isPending}
              disabled={!zahltag}
              onClick={() => bezahlt.mutate({ id: abschluss.id, bezahltAm: zahltag })}
            >
              Bezahlt
            </Button>
          </div>
        ) : null}
        {abschluss?.bezahltAm ? (
          <p className="flex items-center justify-between gap-2 text-sm">
            <span>Bezahlt am {formatDate(abschluss.bezahltAm)}</span>
            <button
              type="button"
              onClick={() => bezahlt.mutate({ id: abschluss.id, bezahltAm: null })}
              className="min-h-9 font-semibold text-brand-700 dark:text-brand-300"
            >
              Zurücknehmen
            </button>
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-2 pt-1">
          <Link
            to={druck}
            className="inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-300 px-3 text-sm font-semibold dark:border-slate-700"
          >
            Druckansicht
          </Link>
          {abschluss?.documentId ? (
            <Link
              to={`/dokumente/${abschluss.documentId}`}
              className="inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-300 px-3 text-sm font-semibold dark:border-slate-700"
            >
              PDF öffnen
            </Link>
          ) : null}
        </div>

        {abschluss ? (
          wiederOeffnen ? (
            <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
              <p>
                Der Monat wird wieder offen, damit sich Einsätze korrigieren lassen. Die abgelegte
                Lohnabrechnung bleibt in den Dokumenten; nach dem neuen Abschluss liegt die korrigierte
                daneben.
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Button variant="secondary" onClick={() => setWiederOeffnen(false)}>
                  Abbrechen
                </Button>
                <Button
                  loading={oeffnen.isPending}
                  onClick={() => oeffnen.mutate(abschluss.id, { onSuccess: () => setWiederOeffnen(false) })}
                >
                  Öffnen
                </Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setWiederOeffnen(true)}
              className="min-h-10 w-full text-sm font-semibold text-slate-500 dark:text-slate-400"
            >
              Monat wieder öffnen
            </button>
          )
        ) : null}
      </div>
    </Dialogfenster>
  )
}

function EinsatzText({
  datum,
  art,
  notiz,
  spesenCents,
}: {
  datum: string
  art: EinsatzArt
  notiz: string
  spesenCents: number
}) {
  const zusatz = [
    art === 'arbeit' ? null : EINSATZ_ART_LABELS[art],
    spesenCents > 0 ? `Spesen ${formatAmount(spesenCents)}` : null,
    notiz || null,
  ].filter(Boolean)
  return (
    <span className="min-w-0 flex-1">
      <span className="block">{formatDate(datum)}</span>
      {zusatz.length > 0 ? (
        <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{zusatz.join(' · ')}</span>
      ) : null}
    </span>
  )
}

function EinsatzDialog({
  einsatz,
  gesperrt,
  onClose,
}: {
  einsatz: Einsatz
  gesperrt: boolean
  onClose: () => void
}) {
  const speichern = useSaveEinsatz()
  const loeschen = useDeleteEinsatz()
  const [datum, setDatum] = useState(einsatz.datum)
  const [stunden, setStunden] = useState(formatStunden(einsatz.minuten))
  const [art, setArt] = useState<EinsatzArt>(einsatz.art)
  const [spesen, setSpesen] = useState(einsatz.spesenCents > 0 ? formatAmount(einsatz.spesenCents) : '')
  const [notiz, setNotiz] = useState(einsatz.notiz)
  const [lokal, setLokal] = useState<Record<string, string>>({})
  const [sicher, setSicher] = useState(false)
  const fehler = speichern.error ?? loeschen.error

  function submit(event: FormEvent) {
    event.preventDefault()
    const minuten = parseStunden(stunden)
    const spesenCents = spesen.trim() ? parseAmountToCents(spesen) : 0
    const fehlt: Record<string, string> = {}
    if (minuten === null) fehlt.stunden = 'Bitte die Dauer eingeben, z. B. 1.5 oder 1:30'
    if (!datum) fehlt.datum = 'Bitte ein Datum wählen'
    if (spesenCents === null || spesenCents < 0) fehlt.spesen = 'Bitte einen Betrag eingeben'
    setLokal(fehlt)
    if (Object.keys(fehlt).length > 0 || minuten === null || spesenCents === null) return
    speichern.mutate(
      {
        id: einsatz.id,
        input: { angestellteId: einsatz.angestellteId, datum, minuten, art, spesenCents, notiz: notiz.trim() },
      },
      { onSuccess: onClose },
    )
  }

  return (
    <Dialogfenster
      titel="Einsatz"
      onClose={onClose}
      footer={
        gesperrt ? undefined : (
          <div className="grid grid-cols-2 gap-2">
            {sicher ? (
              <>
                <Button variant="secondary" onClick={() => setSicher(false)}>
                  Behalten
                </Button>
                <LoeschKnopf disabled={loeschen.isPending} onClick={() => loeschen.mutate(einsatz.id, { onSuccess: onClose })}>
                  Wirklich löschen
                </LoeschKnopf>
              </>
            ) : (
              <LoeschKnopf onClick={() => setSicher(true)}>Löschen</LoeschKnopf>
            )}
          </div>
        )
      }
    >
      {fehler ? <Fehlerbalken text={fehler.message} /> : null}
      {gesperrt ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Der Monat ist abgeschlossen. Um den Einsatz zu ändern, den Monat zuerst wieder öffnen.
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Datum" type="date" value={datum} onChange={(event) => setDatum(event.target.value)} error={lokal.datum} />
            <Field
              label="Stunden"
              inputMode="decimal"
              value={stunden}
              onChange={(event) => setStunden(event.target.value)}
              error={lokal.stunden}
            />
          </div>
          <ArtWahl value={art} onChange={setArt} />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Spesen in CHF" inputMode="decimal" value={spesen} onChange={(event) => setSpesen(event.target.value)} error={lokal.spesen} />
            <Field label="Bemerkung" value={notiz} onChange={(event) => setNotiz(event.target.value)} />
          </div>
          <Formularknoepfe onClose={onClose} loading={speichern.isPending} />
        </form>
      )}
    </Dialogfenster>
  )
}

const SATZ_FELDER: { key: Exclude<keyof SaetzeInput, 'vavGrenzeCents'>; label: string }[] = [
  { key: 'ahvAn', label: 'AHV/IV/EO Arbeitnehmerin' },
  { key: 'ahvAg', label: 'AHV/IV/EO Arbeitgeberin' },
  { key: 'alvAn', label: 'ALV Arbeitnehmerin' },
  { key: 'alvAg', label: 'ALV Arbeitgeberin' },
  { key: 'fakAg', label: 'Familienausgleichskasse' },
  { key: 'bu', label: 'Berufsunfall (Arbeitgeberin)' },
  { key: 'nbu', label: 'Nichtberufsunfall (Arbeitnehmerin)' },
  { key: 'quellensteuer', label: 'Quellensteuer' },
]

/** Die Sätze eines Jahres – aus dem Merkblatt der AKB, das jeweils im Dezember kommt. */
function SaetzeDialog({ daten, year, onClose }: { daten: PutzhilfeDaten; year: number; onClose: () => void }) {
  const speichern = useSaveSaetze()
  const zuruecksetzen = useDeleteSaetze()
  const aktuell = saetzeFuerJahr(year, daten.saetze)
  const [werte, setWerte] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(SATZ_FELDER.map(({ key }) => [key, formatSatz(aktuell.saetze[key])])),
    vavGrenze: formatAmount(aktuell.saetze.vavGrenzeCents),
  }))
  const [lokal, setLokal] = useState<Record<string, string>>({})
  const fehler = speichern.error ?? zuruecksetzen.error

  function submit(event: FormEvent) {
    event.preventDefault()
    const fehlt: Record<string, string> = {}
    const saetze: Record<string, number> = {}
    for (const { key } of SATZ_FELDER) {
      const wert = parseSatz(werte[key] ?? '')
      if (wert === null) fehlt[key] = 'Bitte einen Satz in % eingeben'
      else saetze[key] = wert
    }
    const grenze = parseAmountToCents(werte.vavGrenze ?? '')
    if (grenze === null || grenze <= 0) fehlt.vavGrenze = 'Bitte einen Betrag eingeben'
    setLokal(fehlt)
    if (Object.keys(fehlt).length > 0 || grenze === null) return
    speichern.mutate(
      { year, saetze: { ...(saetze as Omit<SaetzeInput, 'vavGrenzeCents'>), vavGrenzeCents: grenze } },
      { onSuccess: onClose },
    )
  }

  return (
    <Dialogfenster titel={`Sätze ${year}`} onClose={onClose}>
      {fehler ? <Fehlerbalken text={fehler.message} /> : null}
      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        {aktuell.quelle === 'merkblatt'
          ? `Aus dem Merkblatt „Tarife, Ansätze, Grenzbeträge" der AKB für ${year}.`
          : aktuell.quelle === 'uebernommen'
            ? `Für ${year} ist noch nichts erfasst – die App rechnet mit den Sätzen von ${aktuell.ausJahr}. Sobald das neue Merkblatt der AKB da ist, hier nachführen.`
            : `Für ${year} selbst erfasst.`}
      </p>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          {SATZ_FELDER.map(({ key, label }) => (
            <Field
              key={key}
              label={`${label}, %`}
              inputMode="decimal"
              value={werte[key] ?? ''}
              onChange={(event) => setWerte({ ...werte, [key]: event.target.value })}
              error={lokal[key]}
            />
          ))}
        </div>
        <Field
          label="Höchster Jahreslohn im vereinfachten Verfahren, CHF"
          inputMode="decimal"
          value={werte.vavGrenze ?? ''}
          onChange={(event) => setWerte({ ...werte, vavGrenze: event.target.value })}
          error={lokal.vavGrenze}
          hint="Die Eintrittsschwelle des BVG."
        />
        <Formularknoepfe onClose={onClose} loading={speichern.isPending} />
        {aktuell.quelle === 'erfasst' ? (
          <button
            type="button"
            onClick={() => zuruecksetzen.mutate(year, { onSuccess: onClose })}
            className="min-h-10 w-full text-sm font-semibold text-slate-500 dark:text-slate-400"
          >
            Eigene Sätze verwerfen
          </button>
        ) : null}
      </form>
    </Dialogfenster>
  )
}

/** Lohnmeldung und Rechnung der Ausgleichskasse für ein Jahr festhalten. */
function JahrDialog({ daten, year, onClose }: { daten: PutzhilfeDaten; year: number; onClose: () => void }) {
  const speichern = useSaveJahr()
  const bisher = daten.jahre.find((entry) => entry.year === year)
  const [gemeldetAm, setGemeldetAm] = useState(bisher?.gemeldetAm ?? '')
  const [rechnung, setRechnung] = useState(bisher?.rechnungCents != null ? formatAmount(bisher.rechnungCents) : '')
  const [bezahltAm, setBezahltAm] = useState(bisher?.rechnungBezahltAm ?? '')
  const [lokal, setLokal] = useState<Record<string, string>>({})

  function submit(event: FormEvent) {
    event.preventDefault()
    const rechnungCents = rechnung.trim() ? parseAmountToCents(rechnung) : null
    if (rechnung.trim() && rechnungCents === null) {
      setLokal({ rechnung: 'Bitte einen Betrag eingeben' })
      return
    }
    setLokal({})
    speichern.mutate(
      {
        year,
        input: { gemeldetAm: gemeldetAm || null, rechnungCents, rechnungBezahltAm: bezahltAm || null },
      },
      { onSuccess: onClose },
    )
  }

  return (
    <Dialogfenster titel={`Ausgleichskasse ${year}`} onClose={onClose}>
      {speichern.error ? <Fehlerbalken text={speichern.error.message} /> : null}
      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
        Die Lohnmeldung geht bis 30. Januar {year + 1} an die AKB – die Zahlen dafür stehen in der
        Jahresabrechnung. Die Rechnung kommt danach und ist innert 30 Tagen zu bezahlen.
      </p>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Lohnmeldung gemacht am" type="date" value={gemeldetAm} onChange={(event) => setGemeldetAm(event.target.value)} />
        <div className="grid grid-cols-2 gap-2">
          <Field
            label="Rechnung AKB, CHF"
            inputMode="decimal"
            value={rechnung}
            onChange={(event) => setRechnung(event.target.value)}
            error={lokal.rechnung}
          />
          <Field label="Bezahlt am" type="date" value={bezahltAm} onChange={(event) => setBezahltAm(event.target.value)} />
        </div>
        <Formularknoepfe onClose={onClose} loading={speichern.isPending} />
      </form>
    </Dialogfenster>
  )
}
