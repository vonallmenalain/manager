/**
 * Der KI Assistent: was App und Server miteinander austauschen.
 *
 * Der Assistent beantwortet Fragen zu den Daten im Haushalt und führt Aufträge
 * aus. Beides läuft auf dem Server (`apps/api/src/ki`): Nur dort liegen die
 * Daten, und nur dort steht der Schlüssel zum Anbieter. Die App schickt die
 * Frage und zeigt, was zurückkommt.
 */
import { z } from 'zod'

/** So lang darf eine Frage höchstens sein. */
export const KI_FRAGE_MAX = 4000
/** So viele Dateien gehen auf einmal mit einer Frage mit. */
export const KI_DATEIEN_JE_FRAGE = 10
/** So viele Bilder sieht die KI in einem Gespräch höchstens, Ausschnitte mitgezählt. */
export const KI_BILDER_MAX = 20
/** In so viele Ausschnitte wird ein langer Screenshot höchstens geschnitten. */
export const KI_BILDER_JE_DATEI = 6

/** Womit gefragt wird, wenn nur eine Datei dasteht und kein Text. */
export const KI_FRAGE_OHNE_TEXT = 'Bitte ablegen.'

export const kiFrageSchema = z.object({
  frage: z.string().trim().max(KI_FRAGE_MAX, 'Die Frage ist zu lang.').default(''),
  /**
   * Aufträge sofort ausführen statt zur Bestätigung vorzulegen – der Schalter
   * „Direkt ausführen". Er kommt mit jeder Frage mit: Er gehört zum Gerät, und
   * wer ihn umlegt, meint die nächste Frage und nicht eine von gestern.
   */
  direkt: z.boolean().default(false),
})

export type KiFrageInput = z.input<typeof kiFrageSchema>

/** Der Name der Abfrage, mit der das Android-Widget die Seite `/ki` öffnet. */
export const KI_AUFTRAG_PARAMETER = 'auftrag'

/**
 * Ein Auftrag aus dem Android-Widget, bis die App ihn abholt und stellt.
 * `direkt: null`: Das Widget zeigt keinen Schalter, es gilt der auf der Seite.
 */
export const kiAuftragSchema = kiFrageSchema.extend({
  direkt: z.boolean().nullable().default(null),
})

export type KiAuftrag = z.output<typeof kiAuftragSchema>

export const kiSchluesselSchema = z.object({
  schluessel: z
    .string()
    .trim()
    .regex(/^sk-ant-[\w-]{20,300}$/, 'Ein Schlüssel von Anthropic beginnt mit „sk-ant-".'),
})

/** Warum der Assistent gerade nicht antwortet – ein Zustand, der nicht von selbst vergeht. */
export type KiAusGrund = 'schluessel' | 'zugang' | 'guthaben' | 'limit' | 'modell'

export interface KiAus {
  grund: KiAusGrund
  text: string
  /** Was der Anbieter dazu schreibt – hilft beim Beheben. */
  meldung: string | null
}

export type KiAktionStatus =
  /** Wartet auf die Bestätigung. */
  | 'offen'
  | 'erledigt'
  | 'verworfen'
  | 'fehler'
  /** Ausgeführt und danach wieder aufgehoben. */
  | 'zurueckgenommen'

export interface KiAktionZeile {
  /** Leer bei einer blossen Aufzählung, etwa den Einträgen der Einkaufsliste. */
  name: string
  wert: string
}

/** Eine Karte im Gespräch: was der Assistent getan hat oder tun möchte. */
export interface KiAktion {
  id: string
  nr: number
  titel: string
  zeilen: KiAktionZeile[]
  status: KiAktionStatus
  meldung: string | null
  /** Lässt sich nicht zurücknehmen und wartet deshalb immer auf eine Bestätigung. */
  heikel: boolean
  /** Ob der Knopf „Rückgängig" etwas ausrichtet. */
  rueckgaengig: boolean
  /** Wohin die Karte führt, etwa `/dokumente/…`. */
  pfad: string | null
  /** Die Ansichten, die danach neu zu laden sind – Schlüssel der Abfragen in der App. */
  betrifft: string[]
}

/** Wie die KI eine Datei sieht. `nein`: ablegen geht, lesen nicht. */
export type KiLesbar = 'bild' | 'pdf' | 'text' | 'nein'

export interface KiDatei {
  id: string
  nr: number
  name: string
  mimeType: string
  sizeBytes: number
  lesbar: KiLesbar
  /** Das Dokument, zu dem sie wurde, sobald sie abgelegt ist. */
  documentId: string | null
}

/** Eine Frage mit ihrer Antwort. */
export interface KiEintrag {
  id: string
  frage: string
  dateien: { nr: number; name: string }[]
  antwort: string
  /** Wo der Assistent nachgesehen hat, etwa „Einkaufsliste". */
  nachgesehen: string[]
  /** Die Kennungen der Karten, die bei dieser Frage entstanden sind. */
  aktionen: string[]
  /** Was schiefging, falls die Antwort abbrach. */
  fehler: string | null
  am: string
}

export interface KiVerbrauch {
  /** Anteil am Monatslimit, eine Nachkommastelle, höchstens 100. */
  prozent: number
}

/** Alles, was die Seite beim Öffnen braucht. */
export interface KiStand {
  aus: KiAus | null
  verbrauch: KiVerbrauch
  /** Gerade wird eine Frage beantwortet – vielleicht auf einem anderen Gerät gestellt. */
  laeuft: boolean
  verlauf: KiEintrag[]
  aktionen: KiAktion[]
  /** Hochgeladen, aber noch mit keiner Frage verschickt. */
  dateien: KiDatei[]
}

export type KiFehlerArt =
  /** Der Assistent ist abgeschaltet, siehe `aus`. */
  | 'aus'
  /** Das Monatslimit ist erreicht. */
  | 'grenze'
  /** Das Gespräch ist zu lang – es braucht ein neues. */
  | 'neu'
  | 'datei'
  | 'abgebrochen'
  | 'spaeter'

/**
 * Die Antwort kommt Zeile für Zeile, damit der Text erscheint, während die KI
 * schreibt. Jede Zeile ist eines davon als JSON.
 */
export type KiZeile =
  /** Die Frage, zu der alles Folgende gehört. Ein anderes Gerät kennt sie sonst nicht. */
  | { art: 'frage'; frage: string; dateien: KiEintrag['dateien'] }
  /** Das nächste Stück Text. Mit `neu` ersetzt es alles Bisherige. */
  | { art: 'text'; text: string; neu?: true }
  /** Was gerade geschieht: „Sieht nach: Einkaufsliste". */
  | { art: 'schritt'; text: string }
  /** Eine neue oder geänderte Karte. */
  | { art: 'aktion'; aktion: KiAktion }
  /** Ein Lebenszeichen, damit die Verbindung offen bleibt. */
  | { art: 'puls' }
  | { art: 'fertig'; eintrag: KiEintrag; verbrauch: KiVerbrauch }
  | {
      art: 'fehler'
      fehler: string
      grund: KiFehlerArt
      aus: KiAus | null
      verbrauch: KiVerbrauch
      /** Steht die Frage schon im Gespräch? Wenn nicht, kommt sie zurück ins Feld. */
      eintrag: KiEintrag | null
    }
