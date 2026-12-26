/**
 * Was ein Werkzeug des Assistenten ausmacht.
 *
 * Lesende Werkzeuge liefern der KI Daten. Schreibende gehen in zwei Schritten:
 * `bereite` prüft den Auftrag am heutigen Stand der Daten und beschreibt ihn so,
 * wie er auf der Karte steht; erst `tue` ändert etwas. Dazwischen liegt die
 * Bestätigung – oder, bei „Direkt ausführen", gar nichts.
 *
 * Geändert wird ausschliesslich über die Routen der API (`ruf`), mit der
 * Sitzung der Person, die fragt. Der Assistent kann damit nie mehr als sie
 * selbst, und jede Prüfung und jeder Eintrag im Verlauf gilt auch für ihn.
 */
import { createHash } from 'node:crypto'

import type { Bereich, KiAktionZeile } from '@manager/shared'
// Zod 4 steckt in Zod 3.25 mit drin. Hier wird es gebraucht, weil es aus einem
// Schema auch die Beschreibung für die KI macht; die Routen prüfen mit Zod 3.
import { z } from 'zod/v4'

export { z }

/** Eine Absage, die die KI lesen und der Person erklären soll. */
export class WerkzeugFehler extends Error {
  /** Der Status, mit dem eine Route abgelehnt hat. */
  readonly status: number | null

  constructor(message: string, status: number | null = null) {
    super(message)
    this.name = 'WerkzeugFehler'
    this.status = status
  }
}

export type Methode = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/** Ruft eine Route der API auf. Eine Ablehnung wird zum `WerkzeugFehler` mit ihrem Text. */
export type Ruf = <T = unknown>(methode: Methode, pfad: string, koerper?: unknown) => Promise<T>

export interface Umgebung {
  userId: string
  /**
   * Der Bereich, in dem das Gespräch geführt wird. Kein Werkzeug sieht oder
   * ändert etwas ausserhalb: Wer eine Kennung aus dem anderen nennt, bekommt
   * dieselbe Antwort wie bei einer, die es nicht gibt.
   */
  bereich: Bereich
  gespraechId: string
  /** Der heutige Tag in der Schweiz, JJJJ-MM-TT. */
  heute: string
  ruf: Ruf
  /**
   * Beim Vorbereiten false: Ein Vorschlag darf sich auf einen anderen beziehen,
   * der noch nicht bestätigt ist, etwa auf eine neue Kategorie.
   */
  ausfuehren: boolean
}

export interface Schritt {
  methode: Methode
  pfad: string
  koerper?: unknown
}

/**
 * Ein Ausschnitt der Daten, an dem sich erkennen lässt, ob seit der Aktion
 * jemand etwas geändert hat: aus der Antwort von `pfad` das Feld `feld`, davon
 * die Einträge, auf die `wo` passt, und davon nur `felder`.
 */
export interface Ausschnitt {
  pfad: string
  feld: string
  wo?: Record<string, string | number | readonly string[]>
  felder?: readonly string[]
}

export interface Rueckgaengig {
  schritte: Schritt[]
  /**
   * Nur zurücknehmen, wenn dort noch dasselbe steht wie gleich nach der Aktion.
   * Sonst überschriebe „Rückgängig", was inzwischen von Hand geändert wurde.
   */
  unveraendert?: Ausschnitt
}

export interface Getan {
  /** Für die KI: was herausgekommen ist, samt Kennungen. */
  ergebnis: Record<string, unknown>
  /** Ein Zusatz für die Karte, etwa „2 standen schon auf der Liste". */
  meldung?: string
  /** Kennung dessen, was entstanden ist. */
  kennung?: string
  pfad?: string
  rueckgaengig?: Rueckgaengig
}

export interface Plan {
  titel: string
  zeilen: KiAktionZeile[]
  tue: () => Promise<Getan>
}

interface Gemeinsam {
  name: string
  beschreibung: string
  eingabe: z.ZodType
}

export interface LeseWerkzeug extends Gemeinsam {
  art: 'lesen'
  /** Wo nachgesehen wird – steht unter der Antwort. */
  ort: string
  lies: (eingabe: never, u: Umgebung) => Promise<unknown>
}

export interface SchreibWerkzeug extends Gemeinsam {
  art: 'schreiben'
  /** Lässt sich nicht zurücknehmen und braucht darum immer eine Bestätigung. */
  heikel: boolean
  betrifft: readonly string[]
  bereite: (eingabe: never, u: Umgebung) => Promise<Plan>
}

export type Werkzeug = LeseWerkzeug | SchreibWerkzeug

/** Verbindet Schema und Funktion, damit `eingabe` darin seinen Typ hat. */
export function lesend<S extends z.ZodType>(
  werkzeug: Omit<LeseWerkzeug, 'art' | 'eingabe' | 'lies'> & {
    eingabe: S
    lies: (eingabe: z.output<S>, u: Umgebung) => Promise<unknown>
  },
): LeseWerkzeug {
  return { art: 'lesen', ...werkzeug }
}

export function schreibend<S extends z.ZodType>(
  werkzeug: Omit<SchreibWerkzeug, 'art' | 'eingabe' | 'bereite' | 'heikel'> & {
    heikel?: boolean
    eingabe: S
    bereite: (eingabe: z.output<S>, u: Umgebung) => Promise<Plan>
  },
): SchreibWerkzeug {
  return { art: 'schreiben', heikel: false, ...werkzeug }
}

// --------------------------------------------------------- Bausteine

export const datum = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((wert) => {
    const zeit = Date.parse(`${wert}T00:00:00Z`)
    return Number.isFinite(zeit) && new Date(zeit).toISOString().startsWith(wert)
  }, 'Dieses Datum gibt es nicht.')
  .describe('JJJJ-MM-TT')

export const jahr = z.int().min(2000).max(2100)
export const monat = z.int().min(1).max(12)
export const kennung = z.string().min(1).max(60)
/** Beträge gehen in Franken hin und her: Mit Rappen vertut sich die KI um Faktor hundert. */
export const chf = z.number().min(0).max(1_000_000)

export function rappen(franken: number): number {
  return Math.round(franken * 100)
}

/** 123450 → „CHF 1'234.50", wie die App es schreibt. */
export function franken(cents: number): string {
  const [ganze, rest] = (Math.abs(cents) / 100).toFixed(2).split('.') as [string, string]
  const vorzeichen = cents < 0 ? '-' : ''
  return `CHF ${vorzeichen}${ganze.replace(/\B(?=(\d{3})+(?!\d))/g, "'")}.${rest}`
}

/** 2026-12-24 → 24.12.2026 */
export function tag(iso: string): string {
  return iso.split('-').reverse().join('.')
}

/**
 * Macht aus `amountCents: 12050` ein `amount_chf: 120.5` – überall in einer
 * Antwort der API, damit die KI nur Franken zu sehen bekommt.
 */
export function inFranken(wert: unknown): unknown {
  if (Array.isArray(wert)) return wert.map(inFranken)
  if (!wert || typeof wert !== 'object') return wert
  return Object.fromEntries(
    Object.entries(wert).map(([name, inhalt]) =>
      name.endsWith('Cents') && typeof inhalt === 'number'
        ? [`${name.slice(0, -5)}_chf`, inhalt / 100]
        : [name, inFranken(inhalt)],
    ),
  )
}

/** Zeilen für die Karte – was fehlt, fällt weg. */
export function zeilen(
  ...paare: readonly (readonly [name: string, wert: string | null | undefined | false])[]
): KiAktionZeile[] {
  return paare.flatMap(([name, wert]) => (wert ? [{ name, wert }] : []))
}

/** Nur die Felder, die im Auftrag stehen – `undefined` heisst „nicht ändern". */
export function ohneUndefiniertes<T extends object>(werte: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(werte).filter(([, wert]) => wert !== undefined),
  ) as Partial<T>
}

/** Mindestens eine Änderung muss dastehen, sonst ist der Auftrag leer. */
export function verlangeAenderung(werte: object): void {
  if (Object.keys(werte).length === 0) throw new WerkzeugFehler('Es steht keine Änderung im Auftrag.')
}

/** Der Fingerabdruck eines Ausschnitts, siehe `Rueckgaengig.unveraendert`. */
export async function abdruck(ruf: Ruf, ausschnitt: Ausschnitt): Promise<string> {
  const antwort = await ruf<Record<string, unknown>>('GET', ausschnitt.pfad)
  const inhalt = antwort[ausschnitt.feld]
  const passt = (eintrag: Record<string, unknown>): boolean =>
    Object.entries(ausschnitt.wo ?? {}).every(([name, soll]) =>
      Array.isArray(soll) ? soll.includes(eintrag[name]) : eintrag[name] === soll,
    )
  const auswahl = (eintrag: Record<string, unknown>): unknown =>
    ausschnitt.felder ? ausschnitt.felder.map((name) => eintrag[name] ?? null) : eintrag

  const wert = Array.isArray(inhalt)
    ? (inhalt as Record<string, unknown>[]).filter(passt).map(auswahl)
    : inhalt && typeof inhalt === 'object'
      ? auswahl(inhalt as Record<string, unknown>)
      : inhalt
  return createHash('sha256').update(JSON.stringify(wert ?? null)).digest('hex')
}
