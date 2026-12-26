import {
  computePayment,
  DONATION_LABELS,
  monthListLabel,
  monthName,
  type Donation,
  type IncomeEntry,
  type TaxEntry,
  type TaxYearFigures,
  type YearFigures,
} from '@manager/shared'

import { ladePersonen } from './stammdaten.js'
import {
  chf,
  datum,
  franken,
  inFranken,
  jahr,
  kennung,
  lesend,
  monat,
  rappen,
  schreibend,
  tag,
  WerkzeugFehler,
  z,
  zeilen,
  type Ruf,
  type Werkzeug,
} from './typen.js'

type OffenesJahr = Pick<TaxYearFigures, 'year' | 'openCents'>

/** Was die Route zu einem Jahr liefert. */
interface Finanzjahr {
  entries: IncomeEntry[]
  donations: Donation[]
  taxEntries: TaxEntry[]
  taxYears: OffenesJahr[]
  healthInsuranceEntries: TaxEntry[]
  healthInsuranceYears: OffenesJahr[]
  pillar3aEntries: TaxEntry[]
  pillar3aYears: OffenesJahr[]
  figures: YearFigures
}

const ladeJahr = (ruf: Ruf, year: number) => ruf<Finanzjahr>('GET', `/api/finanzen/${year}`)

const ABZUEGE = {
  steuern: { name: 'Steuern', feld: 'taxEntries' },
  krankenkasse: { name: 'Krankenkasse', feld: 'healthInsuranceEntries' },
  'saeule-3a': { name: 'Säule 3a', feld: 'pillar3aEntries' },
} as const

const bisherige = z
  .enum(['behalten', 'ersetzen'])
  .describe(
    'behalten: die Beträge kommen zu den vorhandenen dazu. ersetzen: danach stehen nur noch diese da – zum Korrigieren die ganze Liste angeben.',
  )
const bezeichnung = z.string().trim().max(60).default('')

const kurz = (entry: { label: string; amountCents: number }) => ({
  bezeichnung: entry.label,
  betrag_chf: entry.amountCents / 100,
})

const offene = (jahre: readonly OffenesJahr[]) =>
  jahre
    .filter((eintrag) => eintrag.openCents > 0)
    .map((eintrag) => ({ jahr: eintrag.year, offen_chf: eintrag.openCents / 100 }))

export const FINANZ_WERKZEUGE: Werkzeug[] = [
  lesend({
    name: 'finanzen_lesen',
    ort: 'Finanzen',
    beschreibung:
      'Ein Jahr der Finanzen: Einkommen je Monat und Person, Zehnter, Zahlungen (mit id), Steuern, Krankenkasse, Säule 3a und was davon noch zu verrechnen ist.',
    eingabe: z.object({ jahr }),
    async lies({ jahr: year }, u) {
      const [stand, personen] = await Promise.all([ladeJahr(u.ruf, year), ladePersonen(u.ruf)])
      const name = (id: string) => personen.find((person) => person.id === id)?.name ?? null
      const { months, ...kennzahlen } = stand.figures
      return {
        jahr: year,
        monate: months
          .filter((eintrag) => eintrag.entered)
          .map((eintrag) => ({
            monat: eintrag.month,
            einkommen_chf: eintrag.incomeCents / 100,
            zehnter_chf: eintrag.tithingCents / 100,
            eintraege: stand.entries
              .filter((entry) => entry.month === eintrag.month)
              .map((entry) => ({
                person_id: entry.userId,
                person: name(entry.userId),
                ...kurz(entry),
              })),
          })),
        kennzahlen: inFranken(kennzahlen),
        zahlungen: stand.donations.map((zahlung) => ({
          id: zahlung.id,
          art: DONATION_LABELS[zahlung.kind],
          betrag_chf: zahlung.amountCents / 100,
          bezahlt_am: zahlung.paidOn,
          fuer_monate: monthListLabel(zahlung.coversMonths),
          verrechnet: inFranken({
            steuernCents: zahlung.taxAppliedCents,
            krankenkasseCents: zahlung.healthInsuranceAppliedCents,
            saeule3aCents: zahlung.pillar3aAppliedCents,
          }),
        })),
        steuern: stand.taxEntries.map(kurz),
        krankenkasse: stand.healthInsuranceEntries.map(kurz),
        saeule_3a: stand.pillar3aEntries.map(kurz),
        noch_verrechenbar: {
          steuern: offene(stand.taxYears),
          krankenkasse: offene(stand.healthInsuranceYears),
          saeule_3a: offene(stand.pillar3aYears),
        },
      }
    },
  }),

  schreibend({
    name: 'einkommen_speichern',
    betrifft: ['finanzen'],
    beschreibung: 'Erfasst Einkommen für einen Monat, z.B. den Lohn.',
    eingabe: z.object({
      jahr,
      monat,
      bisherige,
      eintraege: z
        .array(
          z.object({
            person_id: kennung.describe('Wer das Einkommen hat.'),
            bezeichnung: bezeichnung.describe('z.B. "Lohn" oder "13. Monatslohn".'),
            betrag_chf: chf,
          }),
        )
        .max(20),
    }),
    async bereite(eingabe, u) {
      const [stand, personen] = await Promise.all([
        ladeJahr(u.ruf, eingabe.jahr),
        ladePersonen(u.ruf),
      ])
      const vorher = stand.entries
        .filter((entry) => entry.month === eingabe.monat)
        .map(({ userId, label, amountCents }) => ({ userId, label, amountCents }))
      const neu = eingabe.eintraege.map((eintrag) => ({
        userId: eintrag.person_id,
        label: eintrag.bezeichnung,
        amountCents: rappen(eintrag.betrag_chf),
      }))
      const zeile = (entry: (typeof neu)[number], bekannt: boolean) => {
        const person = personen.find((kandidat) => kandidat.id === entry.userId)
        if (!person && !bekannt) throw new WerkzeugFehler('Diese Person gibt es nicht.')
        const text = [person?.name, entry.label].filter(Boolean).join(', ')
        return { name: text, wert: `${franken(entry.amountCents)}${bekannt ? ' (bisher)' : ''}` }
      }
      const behalten = eingabe.bisherige === 'behalten' ? vorher : []
      if (neu.length === 0 && (behalten.length > 0 || vorher.length === 0)) {
        throw new WerkzeugFehler('Es steht keine Änderung im Auftrag.')
      }

      const pfad = `/api/finanzen/${eingabe.jahr}/monat/${eingabe.monat}`
      return {
        titel: `Einkommen ${monthName(eingabe.monat)} ${eingabe.jahr}`,
        zeilen: [
          ...behalten.map((entry) => zeile(entry, true)),
          ...neu.map((entry) => zeile(entry, false)),
          ...(neu.length === 0 ? [{ name: '', wert: 'Alle Beträge dieses Monats löschen' }] : []),
        ],
        async tue() {
          await u.ruf('PUT', pfad, { entries: [...behalten, ...neu] })
          return {
            ergebnis: { eintraege_im_monat: behalten.length + neu.length },
            pfad: '/finanzen',
            rueckgaengig: {
              schritte: [{ methode: 'PUT', pfad, koerper: { entries: vorher } }],
              unveraendert: {
                pfad: `/api/finanzen/${eingabe.jahr}`,
                feld: 'entries',
                wo: { month: eingabe.monat },
              },
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'abzug_speichern',
    betrifft: ['finanzen'],
    beschreibung:
      'Erfasst die im Jahr bezahlten Steuern, die Krankenkasse oder die Einzahlungen in die Säule 3a. Ein Zehntel davon lässt sich mit dem Zehnten verrechnen.',
    eingabe: z.object({
      art: z.enum(['steuern', 'krankenkasse', 'saeule-3a']),
      jahr,
      bisherige,
      eintraege: z.array(z.object({ bezeichnung, betrag_chf: chf })).max(20),
    }),
    async bereite(eingabe, u) {
      const { name, feld } = ABZUEGE[eingabe.art]
      const stand = await ladeJahr(u.ruf, eingabe.jahr)
      const vorher = stand[feld].map(({ label, amountCents }) => ({ label, amountCents }))
      const neu = eingabe.eintraege.map((eintrag) => ({
        label: eintrag.bezeichnung,
        amountCents: rappen(eintrag.betrag_chf),
      }))
      const behalten = eingabe.bisherige === 'behalten' ? vorher : []
      if (neu.length === 0 && (behalten.length > 0 || vorher.length === 0)) {
        throw new WerkzeugFehler('Es steht keine Änderung im Auftrag.')
      }

      const pfad = `/api/finanzen/${eingabe.jahr}/${eingabe.art}`
      return {
        titel: `${name} ${eingabe.jahr}`,
        zeilen: [
          ...behalten.map((entry) => ({
            name: entry.label || name,
            wert: `${franken(entry.amountCents)} (bisher)`,
          })),
          ...neu.map((entry) => ({ name: entry.label || name, wert: franken(entry.amountCents) })),
          ...(neu.length === 0 ? [{ name: '', wert: 'Alle Beträge dieses Jahres löschen' }] : []),
        ],
        async tue() {
          await u.ruf('PUT', pfad, { entries: [...behalten, ...neu] })
          return {
            ergebnis: { eintraege_im_jahr: behalten.length + neu.length },
            pfad: '/finanzen',
            rueckgaengig: {
              schritte: [{ methode: 'PUT', pfad, koerper: { entries: vorher } }],
              unveraendert: { pfad: `/api/finanzen/${eingabe.jahr}`, feld },
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'zahlung_erfassen',
    betrifft: ['finanzen'],
    beschreibung:
      'Erfasst eine Zahlung des Zehnten für ganze Monate, auf Wunsch mit Fastopfer. Den Zehnten rechnet die App aus dem erfassten Einkommen. Verrechnet wird nur, was ausdrücklich verlangt ist.',
    eingabe: z.object({
      jahr,
      monate: z.array(monat).min(1).max(12),
      bezahlt_am: datum.optional().describe('JJJJ-MM-TT; ohne Angabe heute.'),
      fastopfer_pro_monat_chf: chf.default(0),
      steuern_verrechnen_chf: chf.default(0),
      krankenkasse_verrechnen_chf: chf.default(0),
      saeule_3a_verrechnen_chf: chf.default(0),
    }),
    async bereite(eingabe, u) {
      const stand = await ladeJahr(u.ruf, eingabe.jahr)
      const schon = eingabe.monate.filter((month) =>
        stand.donations.some(
          (zahlung) => zahlung.kind === 'zehnten' && zahlung.coversMonths.includes(month),
        ),
      )
      if (schon.length > 0) {
        throw new WerkzeugFehler(`Schon abgerechnet: ${monthListLabel(schon)} ${eingabe.jahr}.`)
      }
      // Leere Jahreslisten heissen: aus allen, in denen noch etwas offen ist,
      // das älteste zuerst – dieselbe Regel wie im Fenster der App.
      const koerper = {
        months: eingabe.monate,
        fastOfferingPerMonthCents: rappen(eingabe.fastopfer_pro_monat_chf),
        taxAppliedCents: rappen(eingabe.steuern_verrechnen_chf),
        taxYears: [],
        healthInsuranceAppliedCents: rappen(eingabe.krankenkasse_verrechnen_chf),
        healthInsuranceYears: [],
        pillar3aAppliedCents: rappen(eingabe.saeule_3a_verrechnen_chf),
        pillar3aYears: [],
        paidOn: eingabe.bezahlt_am ?? u.heute,
      }
      const rechnung = computePayment(
        stand.entries,
        koerper,
        stand.taxYears,
        stand.healthInsuranceYears,
        stand.pillar3aYears,
      )
      const nurWenn = (cents: number) => cents > 0 && franken(cents)
      return {
        titel: `Zahlung ${monthListLabel(rechnung.months)} ${eingabe.jahr}`,
        zeilen: zeilen(
          ['Zehnter', franken(rechnung.tithingCents)],
          ['Steuern verrechnet', nurWenn(rechnung.taxAppliedCents)],
          ['Krankenkasse verrechnet', nurWenn(rechnung.healthInsuranceAppliedCents)],
          ['Säule 3a verrechnet', nurWenn(rechnung.pillar3aAppliedCents)],
          ['Fastopfer', nurWenn(rechnung.fastOfferingCents)],
          ['Total', franken(rechnung.totalCents)],
          ['Bezahlt am', tag(koerper.paidOn)],
        ),
        async tue() {
          const bekannt = new Set(stand.donations.map((zahlung) => zahlung.id))
          const pfad = `/api/finanzen/${eingabe.jahr}/zahlungen`
          const danach = await u.ruf<Finanzjahr>('POST', pfad, koerper)
          const neue = danach.donations.filter((zahlung) => !bekannt.has(zahlung.id))
          return {
            ergebnis: { total_chf: rechnung.totalCents / 100, ids: neue.map(({ id }) => id) },
            pfad: '/finanzen',
            rueckgaengig: {
              schritte: neue.map(({ id }) => ({
                methode: 'DELETE' as const,
                pfad: `${pfad}/${id}`,
              })),
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'zahlung_loeschen',
    heikel: true,
    betrifft: ['finanzen'],
    beschreibung:
      'Löscht eine Zahlung (Zehnter oder Fastopfer). Ihre Monate und was sie verrechnet hat sind danach wieder offen.',
    eingabe: z.object({ jahr, id: kennung }),
    async bereite({ jahr: year, id }, u) {
      const zahlung = (await ladeJahr(u.ruf, year)).donations.find((kandidat) => kandidat.id === id)
      if (!zahlung) throw new WerkzeugFehler('Diese Zahlung gibt es nicht.')
      return {
        titel: 'Zahlung löschen',
        zeilen: zeilen(
          ['Art', DONATION_LABELS[zahlung.kind]],
          ['Betrag', franken(zahlung.amountCents)],
          ['Bezahlt am', tag(zahlung.paidOn)],
          ['Für', `${monthListLabel(zahlung.coversMonths)} ${year}`],
        ),
        async tue() {
          await u.ruf('DELETE', `/api/finanzen/${year}/zahlungen/${id}`)
          return { ergebnis: { geloescht: true }, pfad: '/finanzen' }
        },
      }
    },
  }),
]
