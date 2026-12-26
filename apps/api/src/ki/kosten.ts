/**
 * Was eine Antwort kostet – in Mikro-Dollar, weil ein Preis von 4 Dollar je
 * Million Tokens genau 4 Mikro-Dollar je Token sind.
 *
 * Ohne Datenbank, damit sich die Rechnung einzeln prüfen lässt.
 */

/** Das Modell, mit dem der Assistent arbeitet. Die Preise unten gehören dazu. */
export const MODELL = 'claude-opus-5-6'

export const PREIS = { eingabe: 4, ausgabe: 20, cacheSchreiben: 5, cacheLesen: 0.2 }
/** Springt ein Ersatzmodell ein, zählt der teurere Satz. */
const PREIS_ERSATZ = { eingabe: 5, ausgabe: 25, cacheSchreiben: 6.25, cacheLesen: 0.5 }

interface Versuch {
  model?: string | null
  input_tokens?: number | null
  output_tokens?: number | null
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
}

export interface Nutzung extends Versuch {
  /** Jeder Versuch einzeln, auch der eines Ersatzmodells. */
  iterations?: readonly object[] | null
}

export function kostenVon(usage: Nutzung): number {
  const versuche: readonly Versuch[] = usage.iterations?.length ? usage.iterations : [usage]
  const summe = versuche.reduce((bisher, versuch) => {
    const preis = versuch.model && versuch.model !== MODELL ? PREIS_ERSATZ : PREIS
    return (
      bisher +
      (versuch.input_tokens ?? 0) * preis.eingabe +
      (versuch.output_tokens ?? 0) * preis.ausgabe +
      (versuch.cache_creation_input_tokens ?? 0) * preis.cacheSchreiben +
      (versuch.cache_read_input_tokens ?? 0) * preis.cacheLesen
    )
  }, 0)
  return Math.ceil(summe)
}

/** „2026-12" – der Monat in Schweizer Zeit, nicht in der des Servers. */
export function monatInZuerich(zeit: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' }).format(zeit).slice(0, 7)
}

/**
 * Der Anteil am Monatslimit, mit einer Nachkommastelle und aufgerundet: Steht
 * dort 0 %, war wirklich noch nichts.
 */
export function prozentVon(mikroDollar: number, limitDollar: number): number {
  if (limitDollar <= 0) return 100
  return Math.min(100, Math.ceil((mikroDollar / (limitDollar * 1e6)) * 1000) / 10)
}
