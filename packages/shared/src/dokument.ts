/**
 * Ein Schriftstück, das die App selbst erzeugt – Lohnabrechnung,
 * Jahresabrechnung, Arbeitsvertrag.
 *
 * Es wird zweimal dargestellt: im Browser als Druckansicht und auf dem Server
 * als PDF für die Ablage. Damit beide dasselbe sagen, entsteht der Inhalt nur
 * einmal, hier als Folge einfacher Bausteine. Die zwei Darstellungen
 * entscheiden nur noch über das Aussehen – und eine Zahl, die in der Ansicht
 * stimmt, steht so auch im PDF.
 */

export interface DokSpalte {
  text: string
  /** Anteil an der Breite; die Spalten einer Tabelle teilen sich die ganze Zeile. */
  anteil: number
  rechts?: boolean
}

export interface DokZeile {
  zellen: string[]
  stil?: 'normal' | 'stark' | 'gedaempft'
  /** Ein Strich über der Zeile – vor einem Total. */
  linie?: boolean
}

export type DokBlock =
  /** Zwei Adressen nebeneinander: links die Absenderin, rechts die Empfängerin. */
  | { typ: 'kopf'; links: string[]; rechts: string[] }
  | { typ: 'titel'; text: string; unter?: string }
  | { typ: 'ueberschrift'; text: string }
  | { typ: 'absatz'; text: string; stil?: 'normal' | 'stark' | 'klein' }
  | { typ: 'tabelle'; spalten: DokSpalte[]; zeilen: DokZeile[]; ohneKopf?: boolean }
  /** Linien zum Unterschreiben, darunter je ein Name. */
  | { typ: 'unterschriften'; ortDatum: string; felder: string[] }

export interface Dokument {
  /** Wie das Dokument in der Ablage heisst. */
  titel: string
  bloecke: DokBlock[]
  /** Klein am Fuss jeder Seite. */
  fuss?: string
}
