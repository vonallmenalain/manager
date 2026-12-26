import {
  buildQuarters,
  formatRate,
  LOAN_KINDS,
  mortgageStatus,
  quarterLabel,
  summarizeAmortization,
  type AmortizationPayment,
  type HypothekDaten,
  type LoanInput,
  type MortgageLoan,
  type Quarter,
} from '@manager/shared'

import {
  datum,
  franken,
  inFranken,
  jahr,
  kennung,
  lesend,
  ohneUndefiniertes,
  rappen,
  schreibend,
  tag,
  verlangeAenderung,
  WerkzeugFehler,
  z,
  zeilen,
  type Getan,
  type Ruf,
  type Werkzeug,
} from './typen.js'

const PFAD = '/api/haus/hypothek'

/** Ein Haus kostet mehr als eine Rechnung: hier reicht die Million nicht. */
const chf = z.number().min(0).max(100_000_000)
const prozent = z.number().min(0).max(20)
const promille = (wert: number) => Math.round(wert * 1000)

const lade = (ruf: Ruf) => ruf<HypothekDaten>('GET', PFAD)

function findeVertrag(daten: HypothekDaten, id: string): MortgageLoan {
  const vertrag = daten.loans.find((loan) => loan.id === id)
  if (!vertrag) throw new WerkzeugFehler('Diese Hypothek gibt es nicht.')
  return vertrag
}

function vertragsFelder(loan: LoanInput): LoanInput {
  return {
    name: loan.name,
    kind: loan.kind,
    amountCents: loan.amountCents,
    rateMillipercent: loan.rateMillipercent,
    startDate: loan.startDate,
    endDate: loan.endDate,
    note: loan.note,
  }
}

function beschreibeVertrag(loan: LoanInput) {
  return zeilen(
    ['Name', loan.name],
    ['Art', loan.kind === 'fest' ? 'Festhypothek' : 'SARON-Hypothek'],
    ['Betrag', franken(loan.amountCents)],
    [loan.kind === 'fest' ? 'Zinssatz' : 'Marge', formatRate(loan.rateMillipercent)],
    ['Laufzeit', `${tag(loan.startDate)} – ${loan.endDate ? tag(loan.endDate) : 'offen'}`],
    ['Notiz', loan.note],
  )
}

const tranche = (zahlung: AmortizationPayment) => ({
  year: zahlung.year,
  paidOn: zahlung.paidOn,
  amountCents: zahlung.amountCents,
  note: zahlung.note,
})

export const HYPOTHEK_WERKZEUGE: Werkzeug[] = [
  lesend({
    name: 'hypothek_lesen',
    ort: 'Hypothek',
    beschreibung:
      'Hypotheken mit Zinssatz und Laufzeit, Belehnung, bezahlte und erwartete Zinsen je Quartal, Amortisation und Grunddaten. rateMillipercent und Ähnliches sind Tausendstelprozent: 1250 heisst 1.25 %.',
    eingabe: z.object({}),
    async lies(_eingabe, u) {
      const daten = await lade(u.ruf)
      return inFranken({
        grunddaten: daten.settings,
        vertraege: daten.loans.map((loan) => ({ id: loan.id, ...vertragsFelder(loan) })),
        stand: mortgageStatus(daten, u.heute),
        quartale: buildQuarters(daten, u.heute),
        amortisation: summarizeAmortization(daten, u.heute),
        amortisationszahlungen: daten.amortizations.map((zahlung) => ({
          id: zahlung.id,
          ...tranche(zahlung),
        })),
      })
    },
  }),

  schreibend({
    name: 'hypothek_zinsen_speichern',
    betrifft: ['hypothek'],
    beschreibung:
      'Erfasst die bezahlten Zinsen eines Quartals je Hypothek. Was nicht genannt ist, bleibt, wie es ist; null löscht den Betrag.',
    eingabe: z.object({
      jahr,
      quartal: z.int().min(1).max(4),
      eintraege: z
        .array(z.object({ hypothek_id: kennung, betrag_chf: chf.nullable() }))
        .min(1)
        .max(20),
    }),
    async bereite(eingabe, u) {
      const daten = await lade(u.ruf)
      const vorher = daten.interest
        .filter((zins) => zins.year === eingabe.jahr && zins.quarter === eingabe.quartal)
        .map(({ loanId, amountCents }) => ({ loanId, amountCents }))
      const genannt = new Set(eingabe.eintraege.map((eintrag) => eintrag.hypothek_id))
      const neu = eingabe.eintraege.flatMap(({ hypothek_id, betrag_chf }) =>
        betrag_chf === null ? [] : [{ loanId: hypothek_id, amountCents: rappen(betrag_chf) }],
      )
      const entries = [...vorher.filter((zins) => !genannt.has(zins.loanId)), ...neu]
      const pfad = `${PFAD}/zinsen/${eingabe.jahr}/${eingabe.quartal}`
      return {
        titel: `Zinsen ${quarterLabel(eingabe.jahr, eingabe.quartal as Quarter)}`,
        zeilen: eingabe.eintraege.map(({ hypothek_id, betrag_chf }) => ({
          name: findeVertrag(daten, hypothek_id).name,
          wert: betrag_chf === null ? 'Betrag löschen' : franken(rappen(betrag_chf)),
        })),
        async tue(): Promise<Getan> {
          await u.ruf('PUT', pfad, { entries })
          return {
            ergebnis: { gespeichert: true },
            pfad: '/haus',
            rueckgaengig: {
              schritte: [{ methode: 'PUT', pfad, koerper: { entries: vorher } }],
              unveraendert: {
                pfad: PFAD,
                feld: 'interest',
                wo: { year: eingabe.jahr, quarter: eingabe.quartal },
                felder: ['loanId', 'amountCents'],
              },
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'amortisation_speichern',
    betrifft: ['hypothek'],
    beschreibung: 'Erfasst eine Amortisationszahlung (ohne id) oder ändert eine (mit id).',
    eingabe: z.object({
      id: kennung.optional(),
      jahr: jahr.optional().describe('Für welches Jahr; ohne Angabe das Jahr der Zahlung.'),
      bezahlt_am: datum,
      betrag_chf: chf,
      notiz: z.string().trim().max(200).default(''),
    }),
    async bereite(eingabe, u) {
      const neu = {
        year: eingabe.jahr ?? Number(eingabe.bezahlt_am.slice(0, 4)),
        paidOn: eingabe.bezahlt_am,
        amountCents: rappen(eingabe.betrag_chf),
        note: eingabe.notiz,
      }
      const daten = await lade(u.ruf)
      const vorher = daten.amortizations.find((zahlung) => zahlung.id === eingabe.id)
      if (eingabe.id && !vorher) throw new WerkzeugFehler('Diese Zahlung gibt es nicht.')
      const pfad = `${PFAD}/amortisation`
      return {
        titel: vorher ? 'Amortisation ändern' : 'Amortisation erfassen',
        zeilen: zeilen(
          ['Betrag', franken(neu.amountCents)],
          ['Bezahlt am', tag(neu.paidOn)],
          ['Für das Jahr', String(neu.year)],
          ['Notiz', neu.note],
        ),
        async tue(): Promise<Getan> {
          if (vorher) {
            await u.ruf('PUT', `${pfad}/${vorher.id}`, neu)
            return {
              ergebnis: { id: vorher.id },
              pfad: '/haus',
              rueckgaengig: {
                schritte: [
                  { methode: 'PUT', pfad: `${pfad}/${vorher.id}`, koerper: tranche(vorher) },
                ],
                unveraendert: { pfad: PFAD, feld: 'amortizations', wo: { id: vorher.id } },
              },
            }
          }
          const bekannt = new Set(daten.amortizations.map((zahlung) => zahlung.id))
          const danach = await u.ruf<HypothekDaten>('POST', pfad, neu)
          const id = danach.amortizations.find((zahlung) => !bekannt.has(zahlung.id))?.id
          return {
            ergebnis: { id },
            pfad: '/haus',
            ...(id ? { rueckgaengig: { schritte: [{ methode: 'DELETE', pfad: `${pfad}/${id}` }] } } : {}),
          }
        },
      }
    },
  }),

  schreibend({
    name: 'amortisation_loeschen',
    betrifft: ['hypothek'],
    beschreibung: 'Löscht eine Amortisationszahlung.',
    eingabe: z.object({ id: kennung }),
    async bereite({ id }, u) {
      const zahlung = (await lade(u.ruf)).amortizations.find((kandidat) => kandidat.id === id)
      if (!zahlung) throw new WerkzeugFehler('Diese Zahlung gibt es nicht.')
      const pfad = `${PFAD}/amortisation`
      return {
        titel: 'Amortisation löschen',
        zeilen: zeilen(
          ['Betrag', franken(zahlung.amountCents)],
          ['Bezahlt am', tag(zahlung.paidOn)],
        ),
        async tue(): Promise<Getan> {
          await u.ruf('DELETE', `${pfad}/${id}`)
          return {
            ergebnis: { geloescht: true },
            pfad: '/haus',
            rueckgaengig: { schritte: [{ methode: 'POST', pfad, koerper: tranche(zahlung) }] },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'hypothek_speichern',
    betrifft: ['hypothek'],
    beschreibung:
      'Erfasst einen Hypothekarvertrag (ohne id, dann sind name, art, betrag_chf, zinssatz_prozent und beginn nötig) oder ändert einen (mit id, nur Angegebenes).',
    eingabe: z.object({
      id: kennung.optional(),
      name: z.string().trim().min(1).max(80).optional(),
      art: z.enum(LOAN_KINDS).optional(),
      betrag_chf: chf.optional(),
      zinssatz_prozent: prozent
        .optional()
        .describe('Fest: der Zinssatz. SARON: nur die Marge der Bank.'),
      beginn: datum.optional(),
      ende: datum.nullable().optional().describe('null: ohne festes Ende.'),
      notiz: z.string().trim().max(500).optional(),
    }),
    async bereite(eingabe, u) {
      const daten = await lade(u.ruf)
      const vorher = eingabe.id ? findeVertrag(daten, eingabe.id) : null
      const { betrag_chf: betrag, zinssatz_prozent: satz } = eingabe
      const neu = ohneUndefiniertes({
        name: eingabe.name,
        kind: eingabe.art,
        amountCents: betrag === undefined ? undefined : rappen(betrag),
        rateMillipercent: satz === undefined ? undefined : promille(satz),
        startDate: eingabe.beginn,
        endDate: eingabe.ende,
        note: eingabe.notiz,
      })
      verlangeAenderung(neu)
      const danach = {
        ...(vorher ? vertragsFelder(vorher) : { endDate: null, note: '' }),
        ...neu,
      } as LoanInput
      if (
        !danach.name ||
        !danach.kind ||
        !danach.amountCents ||
        danach.rateMillipercent === undefined ||
        !danach.startDate
      ) {
        throw new WerkzeugFehler('Es braucht Name, Art, Betrag, Zinssatz und Beginn.')
      }

      const pfad = `${PFAD}/vertraege`
      return {
        titel: vorher ? `Hypothek „${vorher.name}" ändern` : 'Hypothek erfassen',
        zeilen: beschreibeVertrag(danach),
        async tue(): Promise<Getan> {
          if (vorher) {
            await u.ruf('PUT', `${pfad}/${vorher.id}`, danach)
            return {
              ergebnis: { id: vorher.id },
              pfad: '/haus',
              rueckgaengig: {
                schritte: [
                  { methode: 'PUT', pfad: `${pfad}/${vorher.id}`, koerper: vertragsFelder(vorher) },
                ],
                unveraendert: {
                  pfad: PFAD,
                  feld: 'loans',
                  wo: { id: vorher.id },
                  felder: ['updatedAt'],
                },
              },
            }
          }
          const bekannt = new Set(daten.loans.map((loan) => loan.id))
          const nachher = await u.ruf<HypothekDaten>('POST', pfad, danach)
          const id = nachher.loans.find((loan) => !bekannt.has(loan.id))?.id
          return {
            ergebnis: { id },
            pfad: '/haus',
            ...(id
              ? {
                  rueckgaengig: {
                    schritte: [{ methode: 'DELETE', pfad: `${pfad}/${id}` }],
                    // Sind inzwischen Zinsen dazu erfasst, gingen sie mit.
                    unveraendert: { pfad: PFAD, feld: 'interest', wo: { loanId: id } },
                  },
                }
              : {}),
          }
        },
      }
    },
  }),

  schreibend({
    name: 'hypothek_loeschen',
    heikel: true,
    betrifft: ['hypothek'],
    beschreibung: 'Löscht einen Hypothekarvertrag samt allen dazu erfassten Zinsen.',
    eingabe: z.object({ id: kennung }),
    async bereite({ id }, u) {
      const daten = await lade(u.ruf)
      const vertrag = findeVertrag(daten, id)
      const zinsen = daten.interest.filter((zins) => zins.loanId === id).length
      return {
        titel: 'Hypothek löschen',
        zeilen: [
          ...beschreibeVertrag(vertrag),
          ...zeilen(['Zinsen', zinsen > 0 && `${zinsen} erfasste Quartale gehen verloren`]),
        ],
        async tue(): Promise<Getan> {
          await u.ruf('DELETE', `${PFAD}/vertraege/${id}`)
          return { ergebnis: { geloescht: true }, pfad: '/haus' }
        },
      }
    },
  }),

  schreibend({
    name: 'hypothek_grunddaten_aendern',
    betrifft: ['hypothek'],
    beschreibung:
      'Ändert die Grunddaten der Finanzierung, z.B. den aktuellen SARON. Nur Angegebenes ändert sich.',
    eingabe: z.object({
      liegenschaftswert_chf: chf.optional(),
      hypothek_zu_beginn_chf: chf.optional(),
      erste_hypothek_chf: chf.optional(),
      amortisation_pro_jahr_chf: chf.optional(),
      uebertrag_chf: chf.optional().describe('Schon amortisiert, bevor in der App erfasst wurde.'),
      uebertrag_datum: datum.nullable().optional(),
      saron_prozent: z.number().min(0).max(10).optional(),
    }),
    async bereite(eingabe, u) {
      const { settings } = await lade(u.ruf)
      const betrag = (wert: number | undefined) => (wert === undefined ? undefined : rappen(wert))
      const saron = eingabe.saron_prozent
      const neu = ohneUndefiniertes({
        propertyValueCents: betrag(eingabe.liegenschaftswert_chf),
        mortgageTotalCents: betrag(eingabe.hypothek_zu_beginn_chf),
        firstMortgageCents: betrag(eingabe.erste_hypothek_chf),
        amortizationPerYearCents: betrag(eingabe.amortisation_pro_jahr_chf),
        carriedOverCents: betrag(eingabe.uebertrag_chf),
        carriedOverDate: eingabe.uebertrag_datum,
        referenceRateMillipercent: saron === undefined ? undefined : promille(saron),
      })
      verlangeAenderung(neu)
      const zeige = (wert: number | undefined) => wert !== undefined && franken(rappen(wert))
      const pfad = `${PFAD}/grunddaten`
      return {
        titel: 'Grunddaten der Hypothek ändern',
        zeilen: zeilen(
          ['Liegenschaftswert', zeige(eingabe.liegenschaftswert_chf)],
          ['Hypothek zu Beginn', zeige(eingabe.hypothek_zu_beginn_chf)],
          ['1. Hypothek', zeige(eingabe.erste_hypothek_chf)],
          ['Amortisation pro Jahr', zeige(eingabe.amortisation_pro_jahr_chf)],
          ['Übertrag', zeige(eingabe.uebertrag_chf)],
          [
            'Übertrag per',
            eingabe.uebertrag_datum === null
              ? '–'
              : eingabe.uebertrag_datum && tag(eingabe.uebertrag_datum),
          ],
          ['SARON', saron !== undefined && formatRate(promille(saron))],
        ),
        async tue(): Promise<Getan> {
          await u.ruf('PUT', pfad, { ...settings, ...neu })
          return {
            ergebnis: { gespeichert: true },
            pfad: '/haus',
            rueckgaengig: {
              schritte: [{ methode: 'PUT', pfad, koerper: settings }],
              unveraendert: { pfad: PFAD, feld: 'settings' },
            },
          }
        },
      }
    },
  }),
]
