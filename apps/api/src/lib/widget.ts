/**
 * Was das Widget auf dem Startbildschirm vom Server braucht und sich ohne
 * Datenbank beantworten lässt – damit es sich prüfen lässt, ohne einen Server
 * zu starten. Die Routen stehen in routes/widget.ts, die App in android/.
 */
import { createHash, randomBytes } from 'node:crypto'

import { parseChecklist, sortChecklist, type NoteKind, type ShoppingSection } from '@manager/shared'

/** Wie lange ein Kopplungscode gilt. Er wird sofort weitergereicht, nie abgetippt. */
export const KOPPLUNG_GUELTIG_MS = 10 * 60 * 1000

/** Mehr offene Codes behält der Server nicht – sonst füllte ein Skript den Speicher. */
const KOPPLUNG_MAX = 200

/** So viel Text einer Notiz zeigt das Widget höchstens. */
export const VORSCHAU_MAX = 400

/** Der SHA-256-Hash eines Schlüssels – nur der liegt in der Datenbank. */
export function hashSchluessel(schluessel: string): string {
  return createHash('sha256').update(schluessel).digest('hex')
}

/** 32 Byte Zufall, als base64url: nicht erratbar und ohne Sonderzeichen in einer Adresse. */
export function neuerSchluessel(): string {
  return randomBytes(32).toString('base64url')
}

/**
 * Der Schlüssel aus `Authorization: Bearer …`, sonst null.
 *
 * Nur der Kopf zählt, nie ein Cookie: Die Widget-Routen sind damit für eine
 * fremde Webseite unerreichbar, auch wenn der Browser angemeldet ist.
 */
export function bearerSchluessel(kopf: string | undefined): string | null {
  if (!kopf) return null
  const treffer = /^Bearer\s+([A-Za-z0-9_-]{20,200})\s*$/.exec(kopf)
  return treffer?.[1] ?? null
}

interface OffeneKopplung {
  userId: string
  bis: number
}

/**
 * Die Codes, mit denen sich ein Telefon verbindet.
 *
 * Der Ablauf: Die angemeldete App holt einen Code und gibt ihn per
 * `intent://` an die Widget-App weiter; die tauscht ihn gegen ihren
 * dauerhaften Schlüssel. Der Code gilt einmal und zehn Minuten.
 *
 * Im Speicher statt in der Datenbank: Er lebt nur Sekunden, und ein Neustart
 * des Servers kostet höchstens einen zweiten Tipp auf „Verbinden".
 */
export function kopplungen(jetzt: () => number = Date.now) {
  const offen = new Map<string, OffeneKopplung>()

  function aufraeumen(): void {
    const t = jetzt()
    for (const [hash, kopplung] of offen) if (kopplung.bis <= t) offen.delete(hash)
  }

  return {
    /** Ein neuer Code für diese Person. */
    ausstellen(userId: string): { code: string; gueltigBis: string } {
      aufraeumen()
      // Der älteste zuerst: Map behält die Reihenfolge des Einfügens.
      while (offen.size >= KOPPLUNG_MAX) {
        const aeltester = offen.keys().next().value
        if (aeltester === undefined) break
        offen.delete(aeltester)
      }
      const code = neuerSchluessel()
      const bis = jetzt() + KOPPLUNG_GUELTIG_MS
      offen.set(hashSchluessel(code), { userId, bis })
      return { code, gueltigBis: new Date(bis).toISOString() }
    },

    /** Für wen der Code ausgestellt wurde – und danach gilt er nicht mehr. */
    einloesen(code: string): string | null {
      const hash = hashSchluessel(code)
      const kopplung = offen.get(hash)
      offen.delete(hash)
      if (!kopplung || kopplung.bis <= jetzt()) return null
      return kopplung.userId
    },

    get anzahl(): number {
      aufraeumen()
      return offen.size
    },
  }
}

/**
 * Der Text einer Notiz, wie ihn das Widget zeigt: ohne Formatierung, gekürzt.
 *
 * Bei einer Checkliste zuerst das Offene, mit Kästchen davor – im Widget will
 * man sehen, was noch zu tun ist, nicht was schon erledigt wurde.
 */
export function notizVorschau(kind: NoteKind, body: string, max = VORSCHAU_MAX): string {
  const text =
    kind === 'liste'
      ? sortChecklist(parseChecklist(body))
          .map((eintrag) => `${eintrag.done ? '☑' : '☐'} ${eintrag.text}`)
          .join('\n')
      : body.replace(/\n{3,}/g, '\n\n').trim()
  if (text.length <= max) return text
  // Nicht mitten im Wort abschneiden, wenn sich ein Leerzeichen anbietet.
  const kurz = text.slice(0, max)
  const luecke = kurz.search(/\s\S*$/)
  return `${(luecke > max * 0.6 ? kurz.slice(0, luecke) : kurz).trimEnd()} …`
}

export interface WidgetEintrag {
  id: string
  text: string
}

export interface WidgetAbteilung {
  name: string
  eintraege: WidgetEintrag[]
}

/** Überschrift für Einträge, deren Abteilung das Widget nicht kennt – wie in der App. */
export const OHNE_ABTEILUNG = 'Noch ohne Abteilung'

/**
 * Die offenen Einträge nach Abteilung, in der Reihenfolge des Ladenrundgangs –
 * dieselbe Ordnung wie in der App (apps/web/src/lib/einkauf.ts). Leere
 * Abteilungen fallen weg, Heimatloses sammelt sich am Ende.
 */
export function einkaufNachAbteilung(
  eintraege: readonly { id: string; text: string; sectionId: string; done: boolean }[],
  abteilungen: readonly ShoppingSection[],
): WidgetAbteilung[] {
  const offen = eintraege.filter((eintrag) => !eintrag.done)
  const gruppen = abteilungen.map((abteilung) => ({
    name: abteilung.name,
    eintraege: offen
      .filter((eintrag) => eintrag.sectionId === abteilung.id)
      .map(({ id, text }) => ({ id, text })),
  }))
  const bekannt = new Set(abteilungen.map((abteilung) => abteilung.id))
  const rest = offen.filter((eintrag) => !bekannt.has(eintrag.sectionId))
  if (rest.length > 0) {
    gruppen.push({ name: OHNE_ABTEILUNG, eintraege: rest.map(({ id, text }) => ({ id, text })) })
  }
  return gruppen.filter((gruppe) => gruppe.eintraege.length > 0)
}

/** Wie das Telefon heisst – kurz und ohne Steuerzeichen, es steht in einer Liste. */
export function geraeteName(roh: unknown): string {
  if (typeof roh !== 'string') return ''
  return roh.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
}
