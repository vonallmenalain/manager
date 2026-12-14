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

/**
 * Teilt die Bausteine in Abschnitte: eine Überschrift mit allem, was bis zur
 * nächsten folgt. Beide Darstellungen brechen eine Seite zwischen zwei
 * Abschnitten um, nicht mitten in einem – solange der Abschnitt auf eine
 * Seite passt.
 *
 * Was vor der ersten Überschrift steht (Adressen, Titel, Vertragsparteien),
 * steht je für sich. Die Unterschriften gehören zum letzten Abschnitt: Allein
 * oben auf einer neuen Seite unterschriebe man ein Blatt ohne Vertragstext.
 */
export function abschnitte(bloecke: readonly DokBlock[]): DokBlock[][] {
  const ergebnis: DokBlock[][] = []
  let offen: DokBlock[] | null = null
  for (const block of bloecke) {
    if (block.typ === 'ueberschrift') {
      offen = [block]
      ergebnis.push(offen)
    } else if (offen && block.typ !== 'titel' && block.typ !== 'kopf') {
      offen.push(block)
    } else {
      offen = null
      ergebnis.push([block])
    }
  }
  return ergebnis
}
