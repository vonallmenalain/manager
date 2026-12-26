import { readFile } from 'node:fs/promises'

import {
  BILL_KINDS,
  BILL_KIND_LABELS,
  billSubject,
  billYear,
  computeDivisionEntry,
  DIVISION_LABELS,
  DIVISION_UNITS,
  DIVISIONS,
  type BillInput,
  type UtilityBill,
} from '@manager/shared'

import { parseUtilityInvoice } from '../../lib/haus-parser.js'
import { extractPdfLines, PdfTextError } from '../../lib/pdf-text.js'
import { originalPfad } from '../dateien.js'
import { dateiFeld, findeDatei } from './dokumente.js'
import { findeKategorie, kategorieFeld } from './stammdaten.js'
import {
  chf,
  datum,
  franken,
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
  type Ruf,
  type Schritt,
  type Umgebung,
  type Werkzeug,
} from './typen.js'

const PFAD = '/api/haus/rechnungen'

async function ladeRechnungen(ruf: Ruf): Promise<UtilityBill[]> {
  return (await ruf<{ bills: UtilityBill[] }>('GET', '/api/haus')).bills
}

async function findeRechnung(id: string, u: Umgebung): Promise<UtilityBill> {
  const rechnung = (await ladeRechnungen(u.ruf)).find((kandidat) => kandidat.id === id)
  if (!rechnung) throw new WerkzeugFehler('Diese Rechnung gibt es nicht.')
  return rechnung
}

function felder(bill: BillInput): BillInput {
  return {
    kind: bill.kind,
    invoiceNumber: bill.invoiceNumber,
    invoiceDate: bill.invoiceDate,
    periodStart: bill.periodStart,
    periodEnd: bill.periodEnd,
    customerNumber: bill.customerNumber,
    sections: bill.sections,
    subtotalCents: bill.subtotalCents,
    prepaidCents: bill.prepaidCents,
    totalCents: bill.totalCents,
    vatCents: bill.vatCents,
    documentId: bill.documentId,
    sourceFile: bill.sourceFile,
    note: bill.note,
  }
}

function beschreibe(bill: BillInput) {
  return zeilen(
    ['Rechnung', `${BILL_KIND_LABELS[bill.kind]} ${billSubject(bill)}`],
    ['Nummer', bill.invoiceNumber],
    ['Datum', tag(bill.invoiceDate)],
    ['Periode', `${tag(bill.periodStart)} – ${tag(bill.periodEnd)}`],
    ...bill.sections.map(
      (section) => [DIVISION_LABELS[section.division], franken(section.amountCents)] as const,
    ),
    ['Akonto abgezogen', bill.prepaidCents > 0 && franken(bill.prepaidCents)],
    ['Rechnungsbetrag', franken(bill.totalCents)],
    ['Notiz', bill.note],
  )
}

async function erfasst(nummer: string, u: Umgebung): Promise<UtilityBill> {
  const rechnung = (await ladeRechnungen(u.ruf)).find((bill) => bill.invoiceNumber === nummer)
  if (!rechnung) throw new WerkzeugFehler('Die Rechnung wurde nicht gespeichert.')
  return rechnung
}

const verbrauchFeld = z.int().min(0).max(100_000_000)

export const HAUS_WERKZEUGE: Werkzeug[] = [
  lesend({
    name: 'haus_lesen',
    ort: 'Haus',
    beschreibung:
      'Alle Rechnungen für Strom, Wasser, Abwasser und Kehricht mit Kosten, Verbrauch und Preis je Einheit. kosten_chf je Sparte sind die Kosten der Periode; rechnungsbetrag_chf ist, was nach Abzug der Akontozahlungen noch zu bezahlen war. Akontorechnungen sind Vorauszahlungen und keine zusätzlichen Kosten.',
    eingabe: z.object({}),
    async lies(_eingabe, u) {
      const rechnungen = await ladeRechnungen(u.ruf)
      return {
        rechnungen: rechnungen.map((bill) => ({
          id: bill.id,
          art: bill.kind,
          nummer: bill.invoiceNumber,
          datum: bill.invoiceDate,
          periode: `${bill.periodStart} bis ${bill.periodEnd}`,
          zaehlt_zum_jahr: billYear(bill),
          sparten: bill.sections.map((section) => {
            const zeile = computeDivisionEntry(bill, section)
            return {
              sparte: section.division,
              kosten_chf: zeile.costCents / 100,
              ...(zeile.quantity === null
                ? {}
                : {
                    verbrauch: zeile.quantity,
                    einheit: zeile.unit,
                    rappen_je_einheit: (zeile.pricePerUnitHundredths ?? 0) / 100,
                  }),
            }
          }),
          akonto_abgezogen_chf: bill.prepaidCents / 100,
          rechnungsbetrag_chf: bill.totalCents / 100,
          dokument_id: bill.documentId,
          ...(bill.note ? { notiz: bill.note } : {}),
        })),
      }
    },
  }),

  schreibend({
    name: 'hausrechnung_ablegen',
    betrifft: ['haus', 'documents'],
    beschreibung:
      'Nimmt eine hochgeladene PDF-Rechnung der Energie- und Wasserversorgung in den Bereich Haus auf und legt das PDF in den Dokumenten ab. Die Werte liest die App selbst aus. Kann sie das nicht, hausrechnung_erfassen nehmen.',
    eingabe: z.object({ datei: dateiFeld, kategorie_id: kategorieFeld.optional() }),
    async bereite(eingabe, u) {
      const datei = await findeDatei(eingabe.datei, u)
      const kategorie = await findeKategorie(eingabe.kategorie_id, u)
      if (datei.mimeType !== 'application/pdf') {
        throw new WerkzeugFehler('Die App liest nur PDF-Rechnungen aus.')
      }
      const daten = await readFile(originalPfad(datei))
      let gelesen: ReturnType<typeof parseUtilityInvoice>
      try {
        gelesen = parseUtilityInvoice(extractPdfLines(daten), datei.name)
      } catch (error) {
        throw new WerkzeugFehler(
          error instanceof PdfTextError ? error.message : 'Dieses PDF liess sich nicht auslesen.',
        )
      }
      const { bill } = gelesen
      if (!bill) {
        throw new WerkzeugFehler(
          `Das ist keine Rechnung, welche die App auslesen kann. ${gelesen.hinweise.join(' ')}`.trim(),
        )
      }
      if ((await ladeRechnungen(u.ruf)).some((r) => r.invoiceNumber === bill.invoiceNumber)) {
        throw new WerkzeugFehler(`Die Rechnung Nr. ${bill.invoiceNumber} ist bereits erfasst.`)
      }

      return {
        titel: 'Rechnung in den Bereich Haus aufnehmen',
        zeilen: [
          ...beschreibe(bill),
          ...zeilen(['Kategorie', kategorie.id && kategorie.name]),
          ...gelesen.hinweise.map((hinweis) => ({ name: 'Hinweis', wert: hinweis })),
        ],
        async tue() {
          const formular = new FormData()
          formular.append('bill', JSON.stringify(bill))
          if (kategorie.id) formular.append('categoryId', kategorie.id)
          formular.append('file', new Blob([daten], { type: datei.mimeType }), datei.name)
          await u.ruf('POST', PFAD, formular)
          const neu = await erfasst(bill.invoiceNumber, u)
          const schritte: Schritt[] = [{ methode: 'DELETE', pfad: `${PFAD}/${neu.id}` }]
          return {
            ergebnis: { id: neu.id, dokument_id: neu.documentId, hinweise: gelesen.hinweise },
            meldung: 'Das PDF liegt in den Dokumenten.',
            kennung: neu.id,
            pfad: '/haus',
            rueckgaengig: { schritte },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'hausrechnung_erfassen',
    betrifft: ['haus'],
    beschreibung:
      'Erfasst eine Rechnung für Strom, Wasser, Abwasser oder Kehricht von Hand – wenn es kein PDF gibt oder die App es nicht auslesen kann.',
    eingabe: z.object({
      art: z.enum(BILL_KINDS).describe('abrechnung für eine Periode oder akonto als Vorauszahlung.'),
      nummer: z.string().trim().min(1).max(40),
      datum,
      periode_von: datum,
      periode_bis: datum,
      sparten: z
        .array(
          z.object({
            sparte: z.enum(DIVISIONS),
            kosten_chf: chf.describe('Kosten der Sparte in der Periode, inklusive Mehrwertsteuer.'),
            verbrauch: verbrauchFeld.optional().describe('kWh oder m³.'),
            zaehler_alt: verbrauchFeld.optional(),
            zaehler_neu: verbrauchFeld.optional(),
          }),
        )
        .min(1)
        .max(4),
      akonto_abgezogen_chf: chf.default(0),
      rechnungsbetrag_chf: chf,
      mwst_chf: chf.default(0),
      dokument_id: kennung.optional().describe('Das dazu abgelegte Dokument.'),
      notiz: z.string().trim().max(500).default(''),
    }),
    async bereite(eingabe, u) {
      const bill: BillInput = {
        kind: eingabe.art,
        invoiceNumber: eingabe.nummer,
        invoiceDate: eingabe.datum,
        periodStart: eingabe.periode_von,
        periodEnd: eingabe.periode_bis,
        customerNumber: null,
        sections: eingabe.sparten.map((sparte) => ({
          division: sparte.sparte,
          amountCents: rappen(sparte.kosten_chf),
          groups: [],
          readings:
            sparte.verbrauch === undefined
              ? []
              : [
                  {
                    tariff: 'einzel',
                    label: '',
                    unit: DIVISION_UNITS[sparte.sparte] ?? '',
                    startValue: sparte.zaehler_alt ?? null,
                    endValue: sparte.zaehler_neu ?? null,
                    quantity: sparte.verbrauch,
                  },
                ],
          positions: [],
          meterPoint: null,
          meterNumber: null,
        })),
        subtotalCents: eingabe.sparten.reduce((summe, s) => summe + rappen(s.kosten_chf), 0),
        prepaidCents: rappen(eingabe.akonto_abgezogen_chf),
        totalCents: rappen(eingabe.rechnungsbetrag_chf),
        vatCents: rappen(eingabe.mwst_chf),
        documentId: eingabe.dokument_id ?? null,
        sourceFile: null,
        note: eingabe.notiz,
      }
      if (bill.periodEnd < bill.periodStart) {
        throw new WerkzeugFehler('Das Ende der Periode liegt vor ihrem Anfang.')
      }
      return {
        titel: 'Rechnung im Bereich Haus erfassen',
        zeilen: beschreibe(bill),
        async tue() {
          await u.ruf('POST', PFAD, bill)
          const neu = await erfasst(bill.invoiceNumber, u)
          return {
            ergebnis: { id: neu.id },
            kennung: neu.id,
            pfad: '/haus',
            rueckgaengig: { schritte: [{ methode: 'DELETE', pfad: `${PFAD}/${neu.id}` }] },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'hausrechnung_aendern',
    betrifft: ['haus'],
    beschreibung:
      'Ändert Angaben einer Rechnung im Bereich Haus. Verbrauch und Kosten je Sparte lassen sich so nicht ändern – dafür die Rechnung löschen und neu erfassen.',
    eingabe: z.object({
      id: kennung,
      nummer: z.string().trim().min(1).max(40).optional(),
      datum: datum.optional(),
      periode_von: datum.optional(),
      periode_bis: datum.optional(),
      rechnungsbetrag_chf: chf.optional(),
      akonto_abgezogen_chf: chf.optional(),
      dokument_id: kennung.nullable().optional(),
      notiz: z.string().trim().max(500).optional(),
    }),
    async bereite(eingabe, u) {
      const vorher = await findeRechnung(eingabe.id, u)
      const { rechnungsbetrag_chf: total, akonto_abgezogen_chf: akonto } = eingabe
      const neu = ohneUndefiniertes({
        invoiceNumber: eingabe.nummer,
        invoiceDate: eingabe.datum,
        periodStart: eingabe.periode_von,
        periodEnd: eingabe.periode_bis,
        totalCents: total === undefined ? undefined : rappen(total),
        prepaidCents: akonto === undefined ? undefined : rappen(akonto),
        documentId: eingabe.dokument_id,
        note: eingabe.notiz,
      })
      verlangeAenderung(neu)
      const danach = { ...felder(vorher), ...neu } as BillInput
      const pfad = `${PFAD}/${eingabe.id}`
      return {
        titel: `Rechnung Nr. ${vorher.invoiceNumber} ändern`,
        zeilen: beschreibe(danach),
        async tue() {
          await u.ruf('PUT', pfad, danach)
          return {
            ergebnis: { id: eingabe.id },
            kennung: eingabe.id,
            pfad: '/haus',
            rueckgaengig: {
              schritte: [{ methode: 'PUT', pfad, koerper: felder(vorher) }],
              unveraendert: {
                pfad: '/api/haus',
                feld: 'bills',
                wo: { id: eingabe.id },
                felder: ['updatedAt'],
              },
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'hausrechnung_loeschen',
    betrifft: ['haus'],
    beschreibung:
      'Löscht eine Rechnung aus dem Bereich Haus. Das abgelegte PDF bleibt in den Dokumenten.',
    eingabe: z.object({ id: kennung }),
    async bereite({ id }, u) {
      const rechnung = await findeRechnung(id, u)
      return {
        titel: 'Rechnung aus dem Bereich Haus löschen',
        zeilen: beschreibe(rechnung),
        async tue() {
          await u.ruf('DELETE', `${PFAD}/${id}`)
          return {
            ergebnis: { geloescht: true },
            pfad: '/haus',
            rueckgaengig: {
              schritte: [{ methode: 'POST', pfad: PFAD, koerper: felder(rechnung) }],
            },
          }
        },
      }
    },
  }),
]
