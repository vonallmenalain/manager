/**
 * Wann die App eine neue Fassung von selbst laden darf.
 *
 * Getrennt von `appUpdate.ts`, damit es sich ohne Browser prüfen lässt: Dort
 * hängt alles am Service Worker, hier steht nur die Abwägung.
 *
 * Neu laden heisst: Die Seite blinkt kurz und baut sich frisch auf, an
 * derselben Adresse. Das stört nicht, solange man gerade nichts tut – wohl
 * aber, wenn ein Fenster offen ist, man tippt, gerade etwas gespeichert wird
 * oder der Finger noch auf dem Bildschirm ist. Dann wartet die neue Fassung,
 * bis Ruhe ist.
 */

/** So lange ohne Berührung, Tippen oder Blättern gilt die App als unbenutzt. */
export const RUHE_MS = 5000

export interface Lage {
  /** Ob die App im Vordergrund ist. */
  sichtbar: boolean
  /** Ein Fenster, ein Auswahlblatt o. Ä. ist offen. */
  fensterOffen: boolean
  /** Eine bildschirmfüllende Fläche wie der Scanner ist offen. */
  vollbildOffen: boolean
  /** Im Feld mit dem Cursor steht Text, der noch nicht abgeschickt ist. */
  eingabeInArbeit: boolean
  /** Es wird gerade etwas zum Server geschickt. */
  speichert: boolean
  /** Wie lange die letzte Berührung, Taste oder Bewegung her ist. */
  seitLetzterEingabeMs: number
}

export function darfNeuLaden(lage: Lage): boolean {
  if (lage.fensterOffen || lage.vollbildOffen || lage.eingabeInArbeit || lage.speichert) return false
  // Im Hintergrund schaut niemand zu: Dort darf es sofort sein, und beim
  // nächsten Öffnen steht schon die neue Fassung da.
  if (!lage.sichtbar) return true
  return lage.seitLetzterEingabeMs >= RUHE_MS
}
