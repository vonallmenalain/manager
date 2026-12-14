import { z } from 'zod'

import { formatAmount } from './documents.js'
import { monthName } from './finance.js'
import { formatDate } from './haus.js'

/**
 * Der Bereich Putzhilfe: eine Hausangestellte im Stundenlohn, abgerechnet im
 * vereinfachten Abrechnungsverfahren mit Unfallversicherung (VAVplus) der
 * Ausgleichskasse des Kantons Bern (AKB).
 *
 * Erfasst werden die Einsätze, gerechnet wird alles andere: der Lohn des
 * Monats mit Ferienentschädigung und Abzügen, was die Arbeitgeberin dazu
 * bezahlt, was für die Rechnung der AKB beiseitezulegen ist, und am Jahresende
 * die Zahlen für die Lohnmeldung.
 *
 * Im VAV rechnet die AKB nur einmal im Jahr ab – Beiträge, Quellensteuer und
 * Unfallprämie kommen zusammen auf eine Rechnung im Februar. Was monatlich vom
 * Lohn abgezogen wird, bleibt bis dahin bei der Arbeitgeberin. Darum zeigt
 * jede Abrechnung auch die Rückstellung: Ohne sie wäre im Februar eine Rechnung
 * zu bezahlen, deren Geld längst ausgegeben ist.
 */

/** Tausendstelprozent je Prozent: 5.30 % → 5300, 0.505 % → 505. */
export const MILLIPROZENT = 1000

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT')

/** Die Kategorie, in der die Dokumente der Putzhilfe in der Ablage liegen. */
export const PUTZHILFE_KATEGORIE = 'Putzhilfe'

// ------------------------------------------------------------------ Rundung

/**
 * Auf 5 Rappen gerundet, kaufmännisch – so rechnen Lohnbuchhaltung und
 * Ausgleichskasse. Der winzige Zuschlag fängt Fliesskommareste wie
 * 2.6249999 ab, die sonst ein „halb" nach unten kippen liessen.
 */
export function rundeAuf5Rappen(cents: number): number {
  return Math.round(cents / 5 + 1e-9) * 5
}

/** Der Anteil eines Satzes in Tausendstelprozent, ungerundet. */
export function anteil(cents: number, millipercent: number): number {
  return (cents * millipercent) / (100 * MILLIPROZENT)
}

/** „5.30", „0.505", „8.33" – höchstens drei Nachkommastellen, mindestens zwei. */
export function formatSatz(millipercent: number): string {
  return (millipercent / MILLIPROZENT).toLocaleString('de-CH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  })
}

/** Liest „5.3", „5,30 %" oder „0.505" als Tausendstelprozent. */
export function parseSatz(input: string): number | null {
  const cleaned = input.replace(/[%\s ]/g, '').replace(',', '.')
  if (!cleaned) return null
  const value = Number(cleaned)
  if (!Number.isFinite(value) || value < 0 || value > 50) return null
  return Math.round(value * MILLIPROZENT)
}

// ----------------------------------------------------------- Ferienzuschlag

/**
 * Der Ferienzuschlag bei Stundenlohn: Wer 4 Wochen Ferien hat, arbeitet 48
 * Wochen und bekommt für 52 bezahlt – 4/48 = 8.33 %. Bei 5 Wochen 5/47 =
 * 10.64 %. Gerechnet wird mit dem Bruch, nicht mit dem gerundeten Prozentsatz.
 */
export function ferienQuote(wochen: number): number {
  return wochen / (52 - wochen)
}

/** Der Zuschlag in Tausendstelprozent, auf Hundertstelprozent gerundet: 4 Wochen → 8330. */
export function ferienMillipercent(wochen: number): number {
  return Math.round(ferienQuote(wochen) * 10_000) * 10
}

// ------------------------------------------------------------------- Sätze

/**
 * Die Sätze eines Jahres, alle in Tausendstelprozent.
 *
 * AN = Arbeitnehmerin (wird vom Lohn abgezogen), AG = Arbeitgeberin (kommt
 * dazu). Die Unfallversicherung ist die von VAVplus: Berufsunfall zahlt die
 * Arbeitgeberin, Nichtberufsunfall die Arbeitnehmerin – Letzteres nur, wenn sie
 * mindestens acht Stunden pro Woche bei derselben Arbeitgeberin arbeitet.
 */
export const saetzeSchema = z.object({
  ahvAn: z.number().int().min(0).max(20 * MILLIPROZENT),
  ahvAg: z.number().int().min(0).max(20 * MILLIPROZENT),
  alvAn: z.number().int().min(0).max(10 * MILLIPROZENT),
  alvAg: z.number().int().min(0).max(10 * MILLIPROZENT),
  fakAg: z.number().int().min(0).max(10 * MILLIPROZENT),
  bu: z.number().int().min(0).max(10 * MILLIPROZENT),
  nbu: z.number().int().min(0).max(10 * MILLIPROZENT),
  quellensteuer: z.number().int().min(0).max(20 * MILLIPROZENT),
  /**
   * Höchster Jahreslohn je Person, bis zu dem das vereinfachte Verfahren
   * zulässig ist – die Eintrittsschwelle des BVG.
   */
  vavGrenzeCents: z.number().int().min(0).max(100_000_00),
})

export type SaetzeInput = z.infer<typeof saetzeSchema>

export interface PutzhilfeSaetze extends SaetzeInput {
  year: number
}

/**
 * Die Sätze aus dem Merkblatt „Tarife, Ansätze, Grenzbeträge" der AKB
 * (Stand 01.12.2026, gültig ab 01.01.2027). Die Grenze des VAV ist die
 * BVG-Eintrittsschwelle 2027 (CHF 23'040).
 *
 * Für spätere Jahre trägt man die Sätze in der App ein, sobald das neue
 * Merkblatt da ist; bis dahin rechnet sie mit dem letzten bekannten Jahr und
 * sagt das dazu.
 */
export const MERKBLATT_SAETZE: readonly PutzhilfeSaetze[] = [
  {
    year: 2027,
    ahvAn: 5300,
    ahvAg: 5300,
    alvAn: 1100,
    alvAg: 1100,
    fakAg: 1450,
    bu: 505,
    nbu: 1432,
    quellensteuer: 5000,
    vavGrenzeCents: 2_304_000,
  },
]

export type SaetzeQuelle = 'erfasst' | 'merkblatt' | 'uebernommen'

export interface SaetzeFuerJahr {
  saetze: PutzhilfeSaetze
  quelle: SaetzeQuelle
  /** Aus welchem Jahr sie stammen – bei „übernommen" ein anderes. */
  ausJahr: number
}

/**
 * Welche Sätze für ein Jahr gelten: die in der App erfassten, sonst die des
 * Merkblatts, sonst die des letzten Jahres davor, das man kennt.
 */
export function saetzeFuerJahr(year: number, erfasst: readonly PutzhilfeSaetze[]): SaetzeFuerJahr {
  const eigene = erfasst.find((entry) => entry.year === year)
  if (eigene) return { saetze: eigene, quelle: 'erfasst', ausJahr: year }

  const merkblatt = MERKBLATT_SAETZE.find((entry) => entry.year === year)
  if (merkblatt) return { saetze: merkblatt, quelle: 'merkblatt', ausJahr: year }

  // Alle bekannten Jahre, erfasste vor dem Merkblatt.
  const bekannt = new Map<number, PutzhilfeSaetze>()
  for (const entry of MERKBLATT_SAETZE) bekannt.set(entry.year, entry)
  for (const entry of erfasst) bekannt.set(entry.year, entry)
  const jahre = [...bekannt.keys()].sort((a, b) => a - b)

  const davor = jahre.filter((jahr) => jahr < year).at(-1)
  const ausJahr = davor ?? jahre[0] ?? 2027
  const saetze = bekannt.get(ausJahr) ?? (MERKBLATT_SAETZE[0] as PutzhilfeSaetze)
  return { saetze: { ...saetze, year }, quelle: 'uebernommen', ausJahr }
}

/**
 * Die Verwaltungskosten der AKB in Prozent der AHV/IV/EO-Beiträge, je nach
 * deren Jahressumme (seit 2017 unverändert). Die Stufe gilt für die ganze
 * Summe – bei einer Putzhilfe ist es immer die erste.
 */
export const VERWALTUNGSKOSTEN_STAFFEL: readonly { bisCents: number; millipercent: number }[] = [
  { bisCents: 500_000, millipercent: 5000 },
  { bisCents: 1_500_000, millipercent: 3000 },
  { bisCents: 6_500_000, millipercent: 1700 },
  { bisCents: 30_000_000, millipercent: 800 },
  { bisCents: Number.POSITIVE_INFINITY, millipercent: 600 },
]

export function verwaltungskostenSatz(beitragssummeCents: number): number {
  const stufe = VERWALTUNGSKOSTEN_STAFFEL.find((entry) => beitragssummeCents <= entry.bisCents)
  return stufe?.millipercent ?? 600
}

/**
 * Mindestlohn des Normalarbeitsvertrags Hauswirtschaft des Bundes für
 * Ungelernte (seit 2026), ohne Ferien- und Feiertagszuschlag. Er gilt erst ab
 * durchschnittlich fünf Stunden pro Woche bei derselben Arbeitgeberin – die
 * App weist darauf hin, verbietet aber nichts.
 */
export const NAV_MINDESTLOHN_CENTS = 2035

// ---------------------------------------------------------- AHV-Nr. und IBAN

/** Nur die Ziffern einer AHV-Nummer. */
function ahvZiffern(input: string): string {
  return input.replace(/\D/g, '')
}

/**
 * Prüft eine AHV-Nummer: 13 Ziffern, beginnt mit 756, Prüfziffer nach EAN-13.
 * Ein Tippfehler fällt so beim Erfassen auf und nicht erst, wenn die
 * Ausgleichskasse die Lohnmeldung zurückschickt.
 */
export function pruefeAhvNummer(input: string): boolean {
  const ziffern = ahvZiffern(input)
  if (!/^756\d{10}$/.test(ziffern)) return false
  let summe = 0
  for (let i = 0; i < 12; i++) {
    summe += Number(ziffern[i]) * (i % 2 === 0 ? 1 : 3)
  }
  return (10 - (summe % 10)) % 10 === Number(ziffern[12])
}

/** „756.1234.5678.97" aus jeder Schreibweise; Unlesbares bleibt, wie es war. */
export function formatAhvNummer(input: string): string {
  const ziffern = ahvZiffern(input)
  if (ziffern.length !== 13) return input.trim()
  return `${ziffern.slice(0, 3)}.${ziffern.slice(3, 7)}.${ziffern.slice(7, 11)}.${ziffern.slice(11)}`
}

/** Prüft eine IBAN nach ISO 13616 (Modulo 97). */
export function pruefeIban(input: string): boolean {
  const iban = input.replace(/\s/g, '').toUpperCase()
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false
  if (iban.startsWith('CH') && iban.length !== 21) return false
  const umgestellt = iban.slice(4) + iban.slice(0, 4)
  let rest = 0
  for (const zeichen of umgestellt) {
    const wert = /\d/.test(zeichen) ? zeichen : String(zeichen.charCodeAt(0) - 55)
    for (const ziffer of wert) rest = (rest * 10 + Number(ziffer)) % 97
  }
  return rest === 1
}

/** „CH93 0076 2011 6238 5295 7" – in Vierergruppen, wie auf jedem Einzahlungsschein. */
export function formatIban(input: string): string {
  const iban = input.replace(/\s/g, '').toUpperCase()
  return iban.replace(/(.{4})(?=.)/g, '$1 ')
}

// ------------------------------------------------------------ Arbeitgeberin

export const arbeitgeberSchema = z.object({
  name: z.string().trim().min(1, 'Bitte den Namen der Arbeitgeberin eingeben').max(120),
  strasse: z.string().trim().max(120).default(''),
  plzOrt: z.string().trim().max(120).default(''),
  telefon: z.string().trim().max(40).default(''),
  email: z.string().trim().max(120).default(''),
  /** Die Abrechnungsnummer bei der Ausgleichskasse des Kantons Bern. */
  abrechnungsnummer: z.string().trim().max(40).default(''),
})

export type Arbeitgeber = z.infer<typeof arbeitgeberSchema>

/** „Bern" aus „3000 Bern" – für „Ort, Datum" unter dem Vertrag. */
export function ortOhnePlz(plzOrt: string): string {
  return plzOrt.replace(/^\s*\d{4,5}\s*/, '').trim() || plzOrt.trim()
}

// -------------------------------------------------------------- Ausweis

export const AUSWEISE = ['CH', 'C', 'B', 'L', 'G', 'S', 'F', 'N', 'andere'] as const
export type Ausweis = (typeof AUSWEISE)[number]

export const AUSWEIS_LABELS: Record<Ausweis, string> = {
  CH: 'Schweizerin',
  C: 'Ausweis C (Niederlassung)',
  B: 'Ausweis B (Aufenthalt)',
  L: 'Ausweis L (Kurzaufenthalt)',
  G: 'Ausweis G (Grenzgängerin)',
  S: 'Ausweis S (Schutzstatus)',
  F: 'Ausweis F (vorläufig aufgenommen)',
  N: 'Ausweis N (Asylsuchende)',
  andere: 'Anderer Ausweis',
}

/**
 * Was die Arbeitgeberin vor dem ersten Arbeitstag tun muss, damit die
 * Anstellung erlaubt ist.
 *
 * Seit dem 23. Oktober 2025 braucht es für Personen mit Schutzstatus S keine
 * Bewilligung mehr, sondern eine Meldung (über EasyGov.swiss) – wie schon
 * länger bei vorläufig Aufgenommenen. Asylsuchende brauchen weiterhin eine
 * Bewilligung. Eine Unterschrift der Arbeitnehmerin, sie habe einen Ausweis,
 * ersetzt beides nicht.
 */
export function ausweisPflicht(ausweis: Ausweis): 'meldung' | 'bewilligung' | null {
  if (ausweis === 'S' || ausweis === 'F') return 'meldung'
  if (ausweis === 'N') return 'bewilligung'
  return null
}

// -------------------------------------------------------- Arbeitnehmerin

export const lohnsatzSchema = z.object({
  /** Ab diesem Tag gilt der Satz – eine Lohnerhöhung ändert keinen alten Monat. */
  gueltigAb: isoDate,
  /** Der vereinbarte Stundenlohn, brutto (vor den Abzügen). */
  betragCents: z.number().int().min(1, 'Bitte einen Stundenlohn eingeben').max(100_000),
  /**
   * Ob die Ferienentschädigung im Betrag schon enthalten ist („CHF 30
   * inklusive Ferien") oder dazukommt („CHF 30 plus 8.33 % Ferien").
   */
  inklFerien: z.boolean().default(false),
})

export type Lohnsatz = z.infer<typeof lohnsatzSchema>

export const STANDARD_TAETIGKEIT =
  'Reinigungsarbeiten im Haushalt der Arbeitgeberin, etwa Staubsaugen und Abstauben, ' +
  'feuchtes Aufnehmen der Böden sowie Reinigen von Küche und Bad. Die Arbeiten werden ' +
  'zu Beginn mündlich festgelegt und können im gegenseitigen Einvernehmen angepasst werden.'

export const STANDARD_PENSUM = '1 bis 2 Stunden pro Woche'

/**
 * Die übliche Einsatzzeit, falls es eine gibt – im Vertrag „…, in der Regel am Dienstagmorgen".
 * Standardmässig leer: Die Einsätze werden laufend vereinbart.
 */
export const STANDARD_EINSATZZEITEN = ''

const angestellteFelder = z.object({
  vorname: z.string().trim().min(1, 'Bitte den Vornamen eingeben').max(80),
  nachname: z.string().trim().min(1, 'Bitte den Nachnamen eingeben').max(80),
  strasse: z.string().trim().max(120).default(''),
  plzOrt: z.string().trim().max(120).default(''),
  geburtsdatum: isoDate.nullable().default(null),
  /** Leer, solange sie noch nicht bekannt ist – sonst geprüft. */
  ahvNummer: z.string().trim().max(20).default(''),
  nationalitaet: z.string().trim().max(60).default(''),
  ausweis: z.enum(AUSWEISE).default('CH'),
  ausweisGueltigBis: isoDate.nullable().default(null),
  /** Wann die Meldung bzw. das Gesuch an die Behörde ging (Ausweis S, F, N). */
  bewilligungGemeldetAm: isoDate.nullable().default(null),
  iban: z.string().trim().max(42).default(''),
  telefon: z.string().trim().max(40).default(''),
  email: z.string().trim().max(120).default(''),

  eintritt: isoDate,
  austritt: isoDate.nullable().default(null),
  /** 4 Wochen ab 20 Jahren, 5 darunter. */
  ferienWochen: z.number().int().min(4).max(6).default(4),
  /**
   * Mindestens acht Stunden pro Woche bei uns: Dann ist sie auch gegen
   * Nichtberufsunfälle versichert, und die Prämie geht vom Lohn ab.
   */
  nbuPflichtig: z.boolean().default(false),
  lohnsaetze: z.array(lohnsatzSchema).min(1, 'Bitte einen Stundenlohn eingeben').max(50),

  // Für den Arbeitsvertrag
  taetigkeit: z.string().trim().max(1000).default(STANDARD_TAETIGKEIT),
  pensum: z.string().trim().max(200).default(STANDARD_PENSUM),
  einsatzzeiten: z.string().trim().max(300).default(STANDARD_EINSATZZEITEN),
  probezeitMonate: z.number().int().min(0).max(3).default(1),

  notiz: z.string().trim().max(1000).default(''),
})

export const angestellteInputSchema = angestellteFelder.superRefine((value, ctx) => {
  if (value.ahvNummer && !pruefeAhvNummer(value.ahvNummer)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['ahvNummer'],
      message: 'Diese AHV-Nummer stimmt nicht – bitte die 13 Ziffern prüfen (756.…)',
    })
  }
  if (value.iban && !pruefeIban(value.iban)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['iban'],
      message: 'Diese IBAN stimmt nicht – bitte prüfen',
    })
  }
  if (value.austritt && value.austritt < value.eintritt) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['austritt'],
      message: 'Der Austritt liegt vor dem Eintritt',
    })
  }
  const daten = value.lohnsaetze.map((satz) => satz.gueltigAb)
  if (new Set(daten).size !== daten.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lohnsaetze'],
      message: 'Zwei Stundenlöhne gelten ab demselben Tag',
    })
  }
})

export type AngestellteInput = z.infer<typeof angestellteInputSchema>

export interface Angestellte extends AngestellteInput {
  id: string
  /** Der zuletzt abgelegte Arbeitsvertrag in den Dokumenten. */
  vertragDocumentId: string | null
  createdAt: string
  updatedAt: string
}

export function vollerName(person: { vorname: string; nachname: string }): string {
  return `${person.vorname} ${person.nachname}`.trim()
}

/** Der Stundenlohn, der an einem Tag gilt – vor dem ersten der erste. */
export function lohnsatzAm(lohnsaetze: readonly Lohnsatz[], datum: string): Lohnsatz | null {
  const sortiert = [...lohnsaetze].sort((a, b) => a.gueltigAb.localeCompare(b.gueltigAb))
  const gueltig = sortiert.filter((satz) => satz.gueltigAb <= datum).at(-1)
  return gueltig ?? sortiert[0] ?? null
}

/**
 * Was eine Abrechnung von der Person festhält – so, wie es am Tag des
 * Abschlusses war. Zieht sie später um, bleibt die alte Abrechnung richtig.
 */
export interface PersonKopf {
  vorname: string
  nachname: string
  strasse: string
  plzOrt: string
  geburtsdatum: string | null
  ahvNummer: string
  iban: string
  ferienWochen: number
}

export function personKopf(person: Angestellte): PersonKopf {
  return {
    vorname: person.vorname,
    nachname: person.nachname,
    strasse: person.strasse,
    plzOrt: person.plzOrt,
    geburtsdatum: person.geburtsdatum,
    ahvNummer: person.ahvNummer ? formatAhvNummer(person.ahvNummer) : '',
    iban: person.iban ? formatIban(person.iban) : '',
    ferienWochen: person.ferienWochen,
  }
}

// --------------------------------------------------------------- Einsätze

export const EINSATZ_ARTEN = ['arbeit', 'ausfall', 'krank'] as const
export type EinsatzArt = (typeof EINSATZ_ARTEN)[number]

/**
 * Bezahlt wird nicht nur, was gearbeitet wurde: Sagt die Arbeitgeberin einen
 * vereinbarten Einsatz ab, schuldet sie den Lohn trotzdem (Art. 324 OR), und
 * bei Krankheit gilt die Lohnfortzahlung. Beides steht als eigene Art in der
 * Abrechnung, damit man später sieht, wofür bezahlt wurde.
 */
export const EINSATZ_ART_LABELS: Record<EinsatzArt, string> = {
  arbeit: 'Gearbeitet',
  ausfall: 'Abgesagt, bezahlt',
  krank: 'Krank, bezahlt',
}

export const einsatzInputSchema = z.object({
  angestellteId: z.string().min(1).max(60),
  datum: isoDate,
  /** Ein Einsatz dauert höchstens einen Arbeitstag. */
  minuten: z
    .number()
    .int()
    .min(1, 'Bitte die Stunden eingeben')
    .max(12 * 60, 'Mehr als 12 Stunden an einem Tag?'),
  art: z.enum(EINSATZ_ARTEN).default('arbeit'),
  /** Auslagen, etwa vorgeschossene Putzmittel – nicht beitragspflichtig. */
  spesenCents: z.number().int().min(0).max(100_000).default(0),
  notiz: z.string().trim().max(200).default(''),
})

export type EinsatzInput = z.infer<typeof einsatzInputSchema>

export interface Einsatz extends EinsatzInput {
  id: string
  createdAt: string
}

/**
 * Liest „1.5", „1,5", „1:30", „1 h 30" oder „90 min" als Minuten.
 * Null für alles, was keine Dauer ist.
 */
export function parseStunden(input: string): number | null {
  const text = input.trim().toLowerCase().replace(',', '.')
  if (!text) return null

  const nurMinuten = /^(\d+)\s*(min|m|minuten)$/.exec(text)
  if (nurMinuten) return validMinuten(Number(nurMinuten[1]))

  const mitDoppelpunkt = /^(\d+)\s*(?::|h|std\.?|stunden?)\s*(\d{1,2})?\s*(min|m)?$/.exec(text)
  if (mitDoppelpunkt && (text.includes(':') || mitDoppelpunkt[2] !== undefined)) {
    return validMinuten(Number(mitDoppelpunkt[1]) * 60 + Number(mitDoppelpunkt[2] ?? 0))
  }

  const dezimal = /^(\d+(?:\.\d+)?)\s*(h|std\.?|stunden?)?$/.exec(text)
  if (dezimal) return validMinuten(Math.round(Number(dezimal[1]) * 60))

  return null
}

function validMinuten(minuten: number): number | null {
  return Number.isFinite(minuten) && minuten > 0 && minuten <= 12 * 60 ? minuten : null
}

/** „1.5", „2", „1.25" – Stunden als Dezimalzahl, wie auf jeder Lohnabrechnung. */
export function formatStunden(minuten: number): string {
  return (minuten / 60).toLocaleString('de-CH', { maximumFractionDigits: 2 })
}

// ------------------------------------------------------- Monatsabrechnung

/** Ein Abzug oder Beitrag mit seinem Satz. */
export interface Posten {
  key: 'ahv' | 'alv' | 'nbu' | 'qst' | 'fak' | 'vk' | 'bu'
  label: string
  /** In Tausendstelprozent; null, wo kein einzelner Satz gilt. */
  millipercent: number | null
  /** Worauf sich der Satz bezieht, wenn nicht auf den Bruttolohn. */
  basis?: string
  cents: number
}

/** Die Stunden eines Monats zu einem Stundenlohn. */
export interface LohnZeile {
  minuten: number
  satzCents: number
  inklFerien: boolean
  cents: number
}

export interface Monatsabrechnung {
  angestellteId: string
  year: number
  month: number
  einsaetze: Pick<Einsatz, 'datum' | 'minuten' | 'art' | 'spesenCents' | 'notiz'>[]
  minuten: number
  lohnZeilen: LohnZeile[]
  ferienWochen: number
  ferienMillipercent: number
  /** Ferienentschädigung, die zu den Stunden dazukommt. */
  ferienZuschlagCents: number
  /** Ferienentschädigung, die in einem Stundenlohn „inklusive Ferien" steckt. */
  ferienImAnsatzCents: number
  /** Lohn ohne Ferienentschädigung. */
  grundlohnCents: number
  ferienCents: number
  /** AHV-pflichtiger Lohn: Grundlohn plus Ferienentschädigung. */
  bruttoCents: number
  abzuege: Posten[]
  abzuegeCents: number
  nettoCents: number
  spesenCents: number
  /** Was überwiesen wird: Nettolohn plus Spesen. */
  auszahlungCents: number
  arbeitgeber: Posten[]
  arbeitgeberCents: number
  /** Was die AKB für diesen Monat in Rechnung stellen wird: Abzüge plus Beiträge der Arbeitgeberin. */
  rueckstellungCents: number
  saetze: PutzhilfeSaetze
  saetzeQuelle: SaetzeQuelle
  nbuPflichtig: boolean
}

export interface MonatsParameter {
  person: Pick<Angestellte, 'id' | 'ferienWochen' | 'nbuPflichtig' | 'lohnsaetze'>
  einsaetze: readonly Einsatz[]
  year: number
  month: number
  saetze: SaetzeFuerJahr
  /** Satz der Verwaltungskosten – hängt an der Jahressumme, siehe werteJahrAus. */
  vkMillipercent?: number
}

export function monatsSchluessel(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`
}

/** Der letzte Tag eines Monats als ISO-Datum. */
export function monatsEnde(year: number, month: number): string {
  const tag = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${monatsSchluessel(year, month)}-${String(tag).padStart(2, '0')}`
}

/**
 * Der Lohn eines Monats. Null, wenn in dem Monat nichts erfasst ist.
 *
 * Jeder Betrag ist auf 5 Rappen gerundet, die Summen ergeben sich daraus –
 * so geht die Abrechnung auf den Rappen auf, und niemand muss eine Differenz
 * von einem Rappen erklären.
 */
export function berechneMonat(params: MonatsParameter): Monatsabrechnung | null {
  const { person, year, month } = params
  const prefix = monatsSchluessel(year, month)
  const einsaetze = params.einsaetze
    .filter((einsatz) => einsatz.angestellteId === person.id && einsatz.datum.startsWith(prefix))
    .sort((a, b) => a.datum.localeCompare(b.datum) || a.createdAt.localeCompare(b.createdAt))
  if (einsaetze.length === 0) return null

  const { saetze } = params.saetze
  const quote = ferienQuote(person.ferienWochen)

  // Stunden je Stundenlohn: Ändert der Lohn mitten im Monat, stehen zwei Zeilen da.
  const zeilen = new Map<string, LohnZeile>()
  for (const einsatz of einsaetze) {
    const satz = lohnsatzAm(person.lohnsaetze, einsatz.datum)
    if (!satz) continue
    const key = `${satz.betragCents}-${satz.inklFerien}`
    const zeile = zeilen.get(key) ?? {
      minuten: 0,
      satzCents: satz.betragCents,
      inklFerien: satz.inklFerien,
      cents: 0,
    }
    zeile.minuten += einsatz.minuten
    zeilen.set(key, zeile)
  }
  const lohnZeilen = [...zeilen.values()].map((zeile) => ({
    ...zeile,
    cents: rundeAuf5Rappen((zeile.minuten * zeile.satzCents) / 60),
  }))

  const ohneFerien = lohnZeilen.filter((z) => !z.inklFerien).reduce((s, z) => s + z.cents, 0)
  const mitFerien = lohnZeilen.filter((z) => z.inklFerien).reduce((s, z) => s + z.cents, 0)
  const ferienZuschlagCents = rundeAuf5Rappen(ohneFerien * quote)
  const ferienImAnsatzCents = rundeAuf5Rappen((mitFerien * quote) / (1 + quote))
  const ferienCents = ferienZuschlagCents + ferienImAnsatzCents
  const bruttoCents = ohneFerien + ferienZuschlagCents + mitFerien
  const grundlohnCents = bruttoCents - ferienCents

  const abzuege: Posten[] = [
    {
      key: 'ahv',
      label: 'AHV/IV/EO',
      millipercent: saetze.ahvAn,
      cents: rundeAuf5Rappen(anteil(bruttoCents, saetze.ahvAn)),
    },
    {
      key: 'alv',
      label: 'Arbeitslosenversicherung (ALV)',
      millipercent: saetze.alvAn,
      cents: rundeAuf5Rappen(anteil(bruttoCents, saetze.alvAn)),
    },
  ]
  if (person.nbuPflichtig) {
    abzuege.push({
      key: 'nbu',
      label: 'Nichtberufsunfall (NBU)',
      millipercent: saetze.nbu,
      cents: rundeAuf5Rappen(anteil(bruttoCents, saetze.nbu)),
    })
  }
  abzuege.push({
    key: 'qst',
    label: 'Quellensteuer (vereinfachtes Verfahren)',
    millipercent: saetze.quellensteuer,
    cents: rundeAuf5Rappen(anteil(bruttoCents, saetze.quellensteuer)),
  })
  const abzuegeCents = abzuege.reduce((summe, posten) => summe + posten.cents, 0)

  const ahvAg = rundeAuf5Rappen(anteil(bruttoCents, saetze.ahvAg))
  const ahvAn = abzuege[0]?.cents ?? 0
  const vkMillipercent = params.vkMillipercent ?? verwaltungskostenSatz(0)
  const arbeitgeber: Posten[] = [
    { key: 'ahv', label: 'AHV/IV/EO', millipercent: saetze.ahvAg, cents: ahvAg },
    {
      key: 'alv',
      label: 'Arbeitslosenversicherung (ALV)',
      millipercent: saetze.alvAg,
      cents: rundeAuf5Rappen(anteil(bruttoCents, saetze.alvAg)),
    },
    {
      key: 'fak',
      label: 'Familienausgleichskasse (FAK)',
      millipercent: saetze.fakAg,
      cents: rundeAuf5Rappen(anteil(bruttoCents, saetze.fakAg)),
    },
    {
      key: 'vk',
      label: 'Verwaltungskosten AKB',
      millipercent: vkMillipercent,
      basis: 'der AHV/IV/EO-Beiträge',
      cents: rundeAuf5Rappen(anteil(ahvAn + ahvAg, vkMillipercent)),
    },
    {
      key: 'bu',
      label: 'Berufsunfall (BU)',
      millipercent: saetze.bu,
      cents: rundeAuf5Rappen(anteil(bruttoCents, saetze.bu)),
    },
  ]
  const arbeitgeberCents = arbeitgeber.reduce((summe, posten) => summe + posten.cents, 0)

  const spesenCents = einsaetze.reduce((summe, einsatz) => summe + einsatz.spesenCents, 0)
  const nettoCents = bruttoCents - abzuegeCents

  return {
    angestellteId: person.id,
    year,
    month,
    einsaetze: einsaetze.map(({ datum, minuten, art, spesenCents: spesen, notiz }) => ({
      datum,
      minuten,
      art,
      spesenCents: spesen,
      notiz,
    })),
    minuten: einsaetze.reduce((summe, einsatz) => summe + einsatz.minuten, 0),
    lohnZeilen,
    ferienWochen: person.ferienWochen,
    ferienMillipercent: ferienMillipercent(person.ferienWochen),
    ferienZuschlagCents,
    ferienImAnsatzCents,
    grundlohnCents,
    ferienCents,
    bruttoCents,
    abzuege,
    abzuegeCents,
    nettoCents,
    spesenCents,
    auszahlungCents: nettoCents + spesenCents,
    arbeitgeber,
    arbeitgeberCents,
    rueckstellungCents: abzuegeCents + arbeitgeberCents,
    saetze,
    saetzeQuelle: params.saetze.quelle,
    nbuPflichtig: person.nbuPflichtig,
  }
}

/**
 * Was ein Stundenlohn pro Stunde bedeutet – für den Arbeitsvertrag. Auf den
 * Rappen gerundet, nicht auf 5: Pro Stunde wäre das zu grob; massgebend ist
 * ohnehin die Abrechnung des Monats.
 */
export interface StundenlohnAufschluesselung {
  grundlohnCents: number
  ferienCents: number
  bruttoCents: number
  abzuege: Posten[]
  nettoCents: number
  ferienMillipercent: number
}

export function stundenlohnAufschluesseln(
  satz: Lohnsatz,
  ferienWochen: number,
  saetze: PutzhilfeSaetze,
  nbuPflichtig: boolean,
): StundenlohnAufschluesselung {
  const quote = ferienQuote(ferienWochen)
  const bruttoCents = satz.inklFerien ? satz.betragCents : Math.round(satz.betragCents * (1 + quote))
  const ferienCents = satz.inklFerien
    ? Math.round((satz.betragCents * quote) / (1 + quote))
    : bruttoCents - satz.betragCents
  const saetzeAbzug: Omit<Posten, 'cents'>[] = [
    { key: 'ahv', label: 'AHV/IV/EO', millipercent: saetze.ahvAn },
    { key: 'alv', label: 'ALV', millipercent: saetze.alvAn },
    ...(nbuPflichtig
      ? [{ key: 'nbu', label: 'Nichtberufsunfall', millipercent: saetze.nbu } as const]
      : []),
    { key: 'qst', label: 'Quellensteuer', millipercent: saetze.quellensteuer },
  ]
  const posten: Posten[] = saetzeAbzug.map((p) => ({
    ...p,
    cents: Math.round(anteil(bruttoCents, p.millipercent ?? 0)),
  }))
  const abzug = posten.reduce((summe, p) => summe + p.cents, 0)
  return {
    grundlohnCents: bruttoCents - ferienCents,
    ferienCents,
    bruttoCents,
    abzuege: posten,
    nettoCents: bruttoCents - abzug,
    ferienMillipercent: ferienMillipercent(ferienWochen),
  }
}

// --------------------------------------------------- Abschluss und Jahr

/**
 * Ein abgeschlossener Monat. Er hält die Abrechnung fest, wie sie an dem Tag
 * aussah, samt Arbeitgeberin und Person – eine spätere Änderung der Sätze,
 * der Adresse oder eines Einsatzes ändert keine Lohnabrechnung, die schon
 * überwiesen und abgelegt ist.
 */
export interface Abschluss {
  id: string
  angestellteId: string
  year: number
  month: number
  abrechnung: Monatsabrechnung
  arbeitgeber: Arbeitgeber
  person: PersonKopf
  abgeschlossenAm: string
  bezahltAm: string | null
  /** Das abgelegte PDF in den Dokumenten; null, wenn es dort gelöscht wurde. */
  documentId: string | null
}

/** Was je Jahr zur Abrechnung mit der AKB festgehalten wird. */
export const jahrInputSchema = z.object({
  /** Wann die Lohnmeldung an die AKB ging. */
  gemeldetAm: isoDate.nullable().default(null),
  /** Der Betrag der AKB-Rechnung, sobald sie da ist. */
  rechnungCents: z.number().int().min(0).max(10_000_000).nullable().default(null),
  rechnungBezahltAm: isoDate.nullable().default(null),
})

export type JahrInput = z.infer<typeof jahrInputSchema>

export interface PutzhilfeJahr extends JahrInput {
  year: number
  /** Die zuletzt abgelegte Jahresabrechnung. */
  documentId: string | null
}

export const bezahltInputSchema = z.object({ bezahltAm: isoDate.nullable() })
export type BezahltInput = z.infer<typeof bezahltInputSchema>

/** Einen Monat abschliessen: Die Abrechnung wird festgehalten und abgelegt. */
export const abschlussInputSchema = z.object({
  angestellteId: z.string().min(1).max(60),
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
})
export type AbschlussInput = z.infer<typeof abschlussInputSchema>

/** Die Jahresabrechnung einer Person ablegen. */
export const jahresabrechnungInputSchema = z.object({
  angestellteId: z.string().min(1).max(60),
})
export type JahresabrechnungInput = z.infer<typeof jahresabrechnungInputSchema>

/** Was beim Ablegen eines Dokuments zurückkommt: die Daten und das Dokument. */
export interface PutzhilfeAblage {
  daten: PutzhilfeDaten
  documentId: string
  /** Lag dieselbe Datei schon in der Ablage, wurde sie verknüpft statt neu abgelegt. */
  bereitsAbgelegt: boolean
}

/** Alles, was die App vom Bereich kennt – eine Antwort, wie bei der Hypothek. */
export interface PutzhilfeDaten {
  arbeitgeber: Arbeitgeber | null
  angestellte: Angestellte[]
  einsaetze: Einsatz[]
  abschluesse: Abschluss[]
  /** Nur die in der App erfassten – die des Merkblatts stehen in MERKBLATT_SAETZE. */
  saetze: PutzhilfeSaetze[]
  jahre: PutzhilfeJahr[]
}

export type MonatsStatus = 'leer' | 'offen' | 'abgeschlossen' | 'bezahlt'

export interface MonatsEintrag {
  month: number
  status: MonatsStatus
  /** Abgeschlossen: die festgehaltene; offen: die laufend gerechnete. */
  abrechnung: Monatsabrechnung | null
  abschluss: Abschluss | null
  /**
   * Abgeschlossen, aber die Einsätze ergäben heute etwas anderes – etwa weil
   * ein Satz geändert wurde. Das ändert die Abrechnung nicht, soll aber
   * auffallen.
   */
  abweichend: boolean
}

export interface Summen {
  minuten: number
  grundlohnCents: number
  ferienCents: number
  bruttoCents: number
  abzuegeCents: number
  nettoCents: number
  spesenCents: number
  auszahlungCents: number
  arbeitgeberCents: number
  rueckstellungCents: number
  /** Je Posten der Abzüge bzw. der Beiträge der Arbeitgeberin. */
  abzug: Record<Posten['key'], number>
  beitrag: Record<Posten['key'], number>
}

export interface Jahresauswertung {
  year: number
  angestellteId: string
  monate: MonatsEintrag[]
  summe: Summen
  /** Die Rechnung, die die AKB aus dem Jahreslohn stellen wird. */
  akb: { posten: Posten[]; totalCents: number }
  /** AKB-Rechnung minus Rückstellung – ein paar Rappen aus der Rundung sind normal. */
  differenzCents: number
  saetze: SaetzeFuerJahr
  ueberVavGrenze: boolean
  /** Beschäftigt in diesem Jahr: von, bis (ISO). */
  von: string | null
  bis: string | null
  offeneMonate: number[]
}

function leereSummen(): Summen {
  const null0 = { ahv: 0, alv: 0, nbu: 0, qst: 0, fak: 0, vk: 0, bu: 0 }
  return {
    minuten: 0,
    grundlohnCents: 0,
    ferienCents: 0,
    bruttoCents: 0,
    abzuegeCents: 0,
    nettoCents: 0,
    spesenCents: 0,
    auszahlungCents: 0,
    arbeitgeberCents: 0,
    rueckstellungCents: 0,
    abzug: { ...null0 },
    beitrag: { ...null0 },
  }
}

function addiere(summe: Summen, a: Monatsabrechnung): void {
  summe.minuten += a.minuten
  summe.grundlohnCents += a.grundlohnCents
  summe.ferienCents += a.ferienCents
  summe.bruttoCents += a.bruttoCents
  summe.abzuegeCents += a.abzuegeCents
  summe.nettoCents += a.nettoCents
  summe.spesenCents += a.spesenCents
  summe.auszahlungCents += a.auszahlungCents
  summe.arbeitgeberCents += a.arbeitgeberCents
  summe.rueckstellungCents += a.rueckstellungCents
  for (const posten of a.abzuege) summe.abzug[posten.key] += posten.cents
  for (const posten of a.arbeitgeber) summe.beitrag[posten.key] += posten.cents
}

/** Ob zwei Abrechnungen dasselbe ergeben – für „abweichend". */
function gleicheZahlen(a: Monatsabrechnung, b: Monatsabrechnung): boolean {
  return (
    a.minuten === b.minuten &&
    a.bruttoCents === b.bruttoCents &&
    a.auszahlungCents === b.auszahlungCents &&
    a.rueckstellungCents === b.rueckstellungCents
  )
}

export interface JahresParameter {
  year: number
  person: Angestellte
  einsaetze: readonly Einsatz[]
  abschluesse: readonly Abschluss[]
  saetze: readonly PutzhilfeSaetze[]
}

/**
 * Das Jahr einer Person: zwölf Monate, abgeschlossene so, wie sie
 * festgehalten sind, offene so, wie sie heute gerechnet würden.
 */
export function werteJahrAus(params: JahresParameter): Jahresauswertung {
  const { year, person } = params
  const saetze = saetzeFuerJahr(year, params.saetze)

  // Erst ohne Verwaltungskosten rechnen, um die Jahressumme der AHV-Beiträge
  // zu kennen – an ihr hängt der Satz.
  const vorlaeufig = Array.from({ length: 12 }, (_, i) =>
    berechneMonat({ person, einsaetze: params.einsaetze, year, month: i + 1, saetze }),
  )
  const bruttoSchaetzung = vorlaeufig.reduce((s, a) => s + (a?.bruttoCents ?? 0), 0)
  const vkMillipercent = verwaltungskostenSatz(
    anteil(bruttoSchaetzung, saetze.saetze.ahvAn + saetze.saetze.ahvAg),
  )

  const summe = leereSummen()
  const monate: MonatsEintrag[] = []
  const offeneMonate: number[] = []

  for (let month = 1; month <= 12; month++) {
    const live = berechneMonat({
      person,
      einsaetze: params.einsaetze,
      year,
      month,
      saetze,
      vkMillipercent,
    })
    const abschluss =
      params.abschluesse.find(
        (entry) => entry.angestellteId === person.id && entry.year === year && entry.month === month,
      ) ?? null

    if (abschluss) {
      addiere(summe, abschluss.abrechnung)
      monate.push({
        month,
        status: abschluss.bezahltAm ? 'bezahlt' : 'abgeschlossen',
        abrechnung: abschluss.abrechnung,
        abschluss,
        abweichend: live === null || !gleicheZahlen(live, abschluss.abrechnung),
      })
    } else if (live) {
      addiere(summe, live)
      offeneMonate.push(month)
      monate.push({ month, status: 'offen', abrechnung: live, abschluss: null, abweichend: false })
    } else {
      monate.push({ month, status: 'leer', abrechnung: null, abschluss: null, abweichend: false })
    }
  }

  const s = saetze.saetze
  const brutto = summe.bruttoCents
  const ahvTotal = rundeAuf5Rappen(anteil(brutto, s.ahvAn + s.ahvAg))
  const akbPosten: Posten[] = [
    {
      key: 'ahv',
      label: 'AHV/IV/EO (Arbeitnehmerin und Arbeitgeberin)',
      millipercent: s.ahvAn + s.ahvAg,
      cents: ahvTotal,
    },
    {
      key: 'alv',
      label: 'ALV (Arbeitnehmerin und Arbeitgeberin)',
      millipercent: s.alvAn + s.alvAg,
      cents: rundeAuf5Rappen(anteil(brutto, s.alvAn + s.alvAg)),
    },
    {
      key: 'fak',
      label: 'Familienausgleichskasse',
      millipercent: s.fakAg,
      cents: rundeAuf5Rappen(anteil(brutto, s.fakAg)),
    },
    {
      key: 'vk',
      label: 'Verwaltungskosten',
      millipercent: verwaltungskostenSatz(ahvTotal),
      basis: 'der AHV/IV/EO-Beiträge',
      cents: rundeAuf5Rappen(anteil(ahvTotal, verwaltungskostenSatz(ahvTotal))),
    },
    {
      key: 'bu',
      label: 'Berufsunfall',
      millipercent: s.bu,
      cents: rundeAuf5Rappen(anteil(brutto, s.bu)),
    },
  ]
  if (summe.abzug.nbu > 0 || person.nbuPflichtig) {
    akbPosten.push({
      key: 'nbu',
      label: 'Nichtberufsunfall',
      millipercent: s.nbu,
      cents: rundeAuf5Rappen(anteil(brutto, s.nbu)),
    })
  }
  akbPosten.push({
    key: 'qst',
    label: 'Quellensteuer',
    millipercent: s.quellensteuer,
    cents: rundeAuf5Rappen(anteil(brutto, s.quellensteuer)),
  })
  const akbTotal = akbPosten.reduce((summeAkb, posten) => summeAkb + posten.cents, 0)

  const mitLohn = monate.filter((m) => m.abrechnung !== null).map((m) => m.month)
  const ersterMonat = mitLohn[0]
  const letzterMonat = mitLohn.at(-1)
  let von: string | null = null
  let bis: string | null = null
  if (ersterMonat !== undefined && letzterMonat !== undefined) {
    // Angestellt ab dem Eintritt, frühestens ab Neujahr – und nie später als
    // der erste Einsatz, für den Lohn erfasst ist.
    const ersterEinsatz =
      monate.find((m) => m.month === ersterMonat)?.abrechnung?.einsaetze[0]?.datum ??
      `${monatsSchluessel(year, ersterMonat)}-01`
    const beginn = person.eintritt > `${year}-01-01` ? person.eintritt : `${year}-01-01`
    von = beginn < ersterEinsatz ? beginn : ersterEinsatz
    bis = person.austritt && person.austritt < `${year}-12-31` ? person.austritt : `${year}-12-31`
    if (bis < monatsEnde(year, letzterMonat)) bis = monatsEnde(year, letzterMonat)
  }

  return {
    year,
    angestellteId: person.id,
    monate,
    summe,
    akb: { posten: akbPosten, totalCents: akbTotal },
    differenzCents: akbTotal - summe.rueckstellungCents,
    saetze,
    ueberVavGrenze: brutto > s.vavGrenzeCents,
    von,
    bis,
    offeneMonate,
  }
}

/**
 * Die Jahre, in denen es für eine Person etwas zu sehen gibt: das Jahr des Eintritts, jedes Jahr
 * mit Einsätzen oder Abschlüssen und das laufende, solange sie angestellt ist. Vor dem Eintritt
 * gibt es das laufende Jahr nicht – wer im Dezember für eine Anstellung ab Januar einrichtet,
 * sähe sonst ein leeres Jahr, in dem sie nie gearbeitet hat.
 */
export function putzhilfeJahre(daten: PutzhilfeDaten, personId: string, heute: string): number[] {
  const jahre = new Set<number>()
  const laufend = Number(heute.slice(0, 4))
  const person = daten.angestellte.find((p) => p.id === personId)
  if (person) {
    const von = Number(person.eintritt.slice(0, 4))
    const bis = person.austritt ? Number(person.austritt.slice(0, 4)) : laufend
    jahre.add(von)
    if (laufend >= von && laufend <= bis) jahre.add(laufend)
  } else {
    jahre.add(laufend)
  }
  for (const einsatz of daten.einsaetze) {
    if (einsatz.angestellteId === personId) jahre.add(Number(einsatz.datum.slice(0, 4)))
  }
  for (const abschluss of daten.abschluesse) {
    if (abschluss.angestellteId === personId) jahre.add(abschluss.year)
  }
  return [...jahre].sort((a, b) => a - b)
}

/** Das gewünschte Jahr, wenn es es gibt, sonst das nächstliegende (bei Gleichstand das spätere). */
export function naechstesJahr(jahre: readonly number[], wunsch: number): number {
  if (jahre.length === 0 || jahre.includes(wunsch)) return wunsch
  return jahre.reduce((best, jahr) => (Math.abs(jahr - wunsch) <= Math.abs(best - wunsch) ? jahr : best))
}

// --------------------------------------------------------------- Hinweise

export interface Hinweis {
  key: string
  ton: 'wichtig' | 'info'
  text: string
  ziel:
    | { art: 'arbeitgeber' }
    | { art: 'person'; personId: string | null }
    | { art: 'vertrag'; personId: string }
    | { art: 'monat'; personId: string; year: number; month: number }
    | { art: 'jahr'; personId: string; year: number }
    | { art: 'saetze'; year: number }
}

function plusTage(iso: string, tage: number): string {
  const datum = new Date(`${iso}T00:00:00Z`)
  datum.setUTCDate(datum.getUTCDate() + tage)
  return datum.toISOString().slice(0, 10)
}

/**
 * Was ansteht – in der Reihenfolge, in der es drängt.
 *
 * Push-Erinnerungen kennt die App noch nicht. Darum steht hier, was sonst
 * vergessen ginge: die Meldung vor dem ersten Arbeitstag, der Lohn bis Ende
 * Monat, die Lohnmeldung bis zum 30. Januar.
 */
export function putzhilfeHinweise(daten: PutzhilfeDaten, heute: string): Hinweis[] {
  const hinweise: Hinweis[] = []
  const jetzt = { year: Number(heute.slice(0, 4)), month: Number(heute.slice(5, 7)) }

  if (!daten.arbeitgeber) {
    hinweise.push({
      key: 'arbeitgeber',
      ton: 'wichtig',
      text: 'Angaben zur Arbeitgeberin erfassen – sie stehen auf jeder Abrechnung.',
      ziel: { art: 'arbeitgeber' },
    })
  }
  if (daten.angestellte.length === 0) {
    hinweise.push({
      key: 'person',
      ton: 'wichtig',
      text: 'Die Putzhilfe erfassen: Name, AHV-Nummer, Stundenlohn.',
      ziel: { art: 'person', personId: null },
    })
  }

  for (const person of daten.angestellte) {
    const name = person.vorname
    const ausgetreten = person.austritt !== null && person.austritt < plusTage(heute, -60)
    if (ausgetreten) continue

    const fehlt = [
      person.ahvNummer ? null : 'AHV-Nummer',
      person.iban ? null : 'IBAN',
      person.geburtsdatum ? null : 'Geburtsdatum',
      person.strasse && person.plzOrt ? null : 'Adresse',
    ].filter((x): x is string => x !== null)
    if (fehlt.length > 0) {
      hinweise.push({
        key: `fehlt-${person.id}`,
        ton: 'wichtig',
        text: `Bei ${name} fehlt noch: ${fehlt.join(', ')}.`,
        ziel: { art: 'person', personId: person.id },
      })
    }

    const pflicht = ausweisPflicht(person.ausweis)
    if (pflicht && !person.bewilligungGemeldetAm) {
      hinweise.push({
        key: `bewilligung-${person.id}`,
        ton: 'wichtig',
        text:
          pflicht === 'meldung'
            ? `${AUSWEIS_LABELS[person.ausweis]}: Die Anstellung vor dem ersten Arbeitstag melden (EasyGov.swiss). Danach in den Angaben das Datum eintragen.`
            : `${AUSWEIS_LABELS[person.ausweis]}: Vor dem ersten Arbeitstag braucht es eine Bewilligung des Kantons.`,
        ziel: { art: 'person', personId: person.id },
      })
    }
    if (person.ausweisGueltigBis) {
      if (person.ausweisGueltigBis < heute) {
        hinweise.push({
          key: `ausweis-${person.id}`,
          ton: 'wichtig',
          text: `Der Ausweis von ${name} ist seit ${formatDate(person.ausweisGueltigBis)} abgelaufen – den verlängerten zeigen lassen.`,
          ziel: { art: 'person', personId: person.id },
        })
      } else if (person.ausweisGueltigBis <= plusTage(heute, 60)) {
        hinweise.push({
          key: `ausweis-${person.id}`,
          ton: 'info',
          text: `Der Ausweis von ${name} läuft am ${formatDate(person.ausweisGueltigBis)} ab.`,
          ziel: { art: 'person', personId: person.id },
        })
      }
    }

    if (!person.vertragDocumentId) {
      hinweise.push({
        key: `vertrag-${person.id}`,
        ton: 'info',
        text: `Arbeitsvertrag für ${name} erstellen, zweimal ausdrucken und unterschreiben.`,
        ziel: { art: 'vertrag', personId: person.id },
      })
    }

    const aktuell = lohnsatzAm(person.lohnsaetze, heute)
    if (aktuell) {
      const grundlohn = aktuell.inklFerien
        ? Math.round(aktuell.betragCents / (1 + ferienQuote(person.ferienWochen)))
        : aktuell.betragCents
      if (grundlohn < NAV_MINDESTLOHN_CENTS) {
        hinweise.push({
          key: `mindestlohn-${person.id}`,
          ton: 'info',
          text: `Der Stundenlohn liegt unter dem Mindestlohn des NAV Hauswirtschaft (CHF ${formatAmount(NAV_MINDESTLOHN_CENTS)} ohne Ferien). Er gilt ab durchschnittlich 5 Stunden pro Woche.`,
          ziel: { art: 'person', personId: person.id },
        })
      }
    }

    for (const year of putzhilfeJahre(daten, person.id, heute)) {
      const auswertung = werteJahrAus({
        year,
        person,
        einsaetze: daten.einsaetze,
        abschluesse: daten.abschluesse,
        saetze: daten.saetze,
      })

      for (const eintrag of auswertung.monate) {
        const vorbei = year < jetzt.year || (year === jetzt.year && eintrag.month < jetzt.month)
        const laufend = year === jetzt.year && eintrag.month === jetzt.month
        const monat = `${monthName(eintrag.month)} ${year}`
        if (eintrag.status === 'offen' && (vorbei || (laufend && heute >= plusTage(monatsEnde(year, eintrag.month), -4)))) {
          hinweise.push({
            key: `abschliessen-${person.id}-${year}-${eintrag.month}`,
            ton: vorbei ? 'wichtig' : 'info',
            text: `Lohn ${monat} abschliessen – der Lohn ist spätestens Ende Monat fällig.`,
            ziel: { art: 'monat', personId: person.id, year, month: eintrag.month },
          })
        }
        if (eintrag.status === 'abgeschlossen' && eintrag.abrechnung) {
          hinweise.push({
            key: `bezahlen-${person.id}-${year}-${eintrag.month}`,
            ton: 'wichtig',
            text: `Lohn ${monat} überweisen: CHF ${formatAmount(eintrag.abrechnung.auszahlungCents)} an ${name}.`,
            ziel: { art: 'monat', personId: person.id, year, month: eintrag.month },
          })
        }
      }

      if (auswertung.ueberVavGrenze) {
        hinweise.push({
          key: `vav-${person.id}-${year}`,
          ton: 'wichtig',
          text: `Der Lohn ${year} liegt über CHF ${formatAmount(auswertung.saetze.saetze.vavGrenzeCents)} – dafür ist das vereinfachte Verfahren nicht mehr zulässig. Mit der AKB klären.`,
          ziel: { art: 'jahr', personId: person.id, year },
        })
      }

      const jahr = daten.jahre.find((entry) => entry.year === year)
      if (year < jetzt.year && auswertung.summe.bruttoCents > 0 && !jahr?.gemeldetAm) {
        hinweise.push({
          key: `meldung-${year}`,
          ton: 'wichtig',
          text: `Lohnmeldung ${year} an die Ausgleichskasse – bis 30. Januar ${year + 1}.`,
          ziel: { art: 'jahr', personId: person.id, year },
        })
      }
      if (jahr?.rechnungCents != null && !jahr.rechnungBezahltAm) {
        hinweise.push({
          key: `rechnung-${year}`,
          ton: 'wichtig',
          text: `AKB-Rechnung ${year} bezahlen: CHF ${formatAmount(jahr.rechnungCents)} (innert 30 Tagen).`,
          ziel: { art: 'jahr', personId: person.id, year },
        })
      }
      if (
        auswertung.saetze.quelle === 'uebernommen' &&
        auswertung.summe.bruttoCents > 0 &&
        !hinweise.some((h) => h.key === `saetze-${year}`)
      ) {
        hinweise.push({
          key: `saetze-${year}`,
          ton: 'info',
          text: `Für ${year} sind noch keine Sätze erfasst – gerechnet wird mit denen von ${auswertung.saetze.ausJahr}. Das neue Merkblatt der AKB kommt jeweils im Dezember.`,
          ziel: { art: 'saetze', year },
        })
      }
    }
  }

  // Doppelte (etwa die Lohnmeldung bei zwei Personen) nur einmal.
  const gesehen = new Set<string>()
  const eindeutig = hinweise.filter((h) => (gesehen.has(h.key) ? false : (gesehen.add(h.key), true)))
  return eindeutig.sort((a, b) => (a.ton === b.ton ? 0 : a.ton === 'wichtig' ? -1 : 1))
}
