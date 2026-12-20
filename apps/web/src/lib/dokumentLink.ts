/**
 * Der Link auf ein einzelnes Dokument – zum Weitergeben, etwa per WhatsApp.
 *
 * Er zeigt auf dieselbe Seite, die man in der App beim Antippen eines
 * Dokuments sieht, und trägt nichts als dessen Kennung: keinen Titel, keinen
 * Schlüssel, keine Freigabe. Wer ihn öffnet, braucht deshalb ein Konto im
 * Haushalt. Ist er nicht angemeldet, erscheint die Anmeldung, und danach geht
 * das Dokument auf – die Adresse bleibt dabei stehen (siehe App.tsx).
 *
 * Weil die Adresse im Geltungsbereich des Managers liegt, öffnet Android einen
 * solchen Link aus einer anderen App heraus in der installierten Web-App statt
 * im Browser.
 */
// Mit .ts-Endung, damit `node --test` die Datei ohne Bündler laden kann.
import { MANAGER_BASENAME } from './appScopes.ts'

/** Wie die Detailseite im Router heisst – ohne das Präfix der App. */
const DOKUMENT_PFAD = /^\/dokumente\/([^/]+)\/?$/

/** Die volle Adresse, unter der ein Dokument im Manager direkt aufgeht. */
export function dokumentLink(origin: string, id: string): string {
  return `${origin.replace(/\/+$/, '')}${MANAGER_BASENAME}/dokumente/${encodeURIComponent(id)}`
}

/**
 * Zeigt dieser Pfad auf ein einzelnes Dokument? Dann dessen Kennung.
 *
 * Gebraucht vor der Anmeldung: Dort läuft noch kein Router, und die Seite soll
 * trotzdem sagen können, dass gleich ein geteiltes Dokument aufgeht.
 */
export function dokumentAusPfad(pathname: string): string | null {
  if (!pathname.startsWith(`${MANAGER_BASENAME}/`)) return null
  const treffer = DOKUMENT_PFAD.exec(pathname.slice(MANAGER_BASENAME.length))
  if (!treffer?.[1]) return null
  try {
    return decodeURIComponent(treffer[1])
  } catch {
    // Eine kaputte Kodierung ist kein Dokument, sondern ein verstümmelter Link.
    return null
  }
}
