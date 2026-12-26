import type { Bereich } from '@manager/shared'

import { DOCBASE_WERKZEUGE } from './docbase.js'
import { DOKUMENT_WERKZEUGE } from './dokumente.js'
import { EINKAUF_WERKZEUGE } from './einkauf.js'
import { FINANZ_WERKZEUGE } from './finanzen.js'
import { HAUS_WERKZEUGE } from './haus.js'
import { HYPOTHEK_WERKZEUGE } from './hypothek.js'
import { NOTIZ_WERKZEUGE } from './notizen.js'
import { PUTZHILFE_WERKZEUGE } from './putzhilfe.js'
import { STAMMDATEN_WERKZEUGE } from './stammdaten.js'
import { z, type Werkzeug } from './typen.js'

export * from './typen.js'

/**
 * Was der Assistent im jeweiligen Bereich kann. Was hier nicht steht, gibt es
 * dort für ihn nicht: In der DocBase ist das alles, was zum Haushalt gehört.
 *
 * Die Reihenfolge bleibt immer gleich: Der Anbieter hält die Liste im
 * Zwischenspeicher, und schon ein vertauschter Eintrag machte ihn wertlos.
 */
export const WERKZEUGE: Record<Bereich, readonly Werkzeug[]> = {
  manager: [
    ...EINKAUF_WERKZEUGE,
    ...NOTIZ_WERKZEUGE,
    ...DOKUMENT_WERKZEUGE,
    ...STAMMDATEN_WERKZEUGE,
    ...FINANZ_WERKZEUGE,
    ...HAUS_WERKZEUGE,
    ...HYPOTHEK_WERKZEUGE,
    ...PUTZHILFE_WERKZEUGE,
  ],
  docbase: DOCBASE_WERKZEUGE,
}

export function findeWerkzeug(name: string, bereich: Bereich): Werkzeug | undefined {
  return WERKZEUGE[bereich].find((werkzeug) => werkzeug.name === name)
}

/** Lässt sich nicht zurücknehmen. Gilt in beiden Bereichen gleich. */
export function istHeikel(name: string): boolean {
  const werkzeug = findeWerkzeug(name, 'manager')
  return werkzeug?.art === 'schreiben' && werkzeug.heikel
}

export interface Beschreibung {
  name: string
  description: string
  input_schema: { type: 'object'; [schluessel: string]: unknown }
}

/** Das Schema der Eingabe, ohne das, was der KI nichts sagt und nur Tokens kostet. */
export function eingabeSchema(schema: z.ZodType): Beschreibung['input_schema'] {
  const aufgeraeumt = (wert: unknown): unknown => {
    if (Array.isArray(wert)) return wert.map(aufgeraeumt)
    if (!wert || typeof wert !== 'object') return wert
    return Object.fromEntries(
      Object.entries(wert)
        .filter(([name, inhalt]) => name !== '$schema' && Math.abs(Number(inhalt)) !== Number.MAX_SAFE_INTEGER)
        .map(([name, inhalt]) => [name, aufgeraeumt(inhalt)]),
    )
  }
  return aufgeraeumt(z.toJSONSchema(schema, { io: 'input' })) as Beschreibung['input_schema']
}

export function beschreibungen(bereich: Bereich): Beschreibung[] {
  return WERKZEUGE[bereich].map((werkzeug) => ({
    name: werkzeug.name,
    description:
      werkzeug.art === 'schreiben' && werkzeug.heikel
        ? `${werkzeug.beschreibung} Braucht immer eine Bestätigung.`
        : werkzeug.beschreibung,
    input_schema: eingabeSchema(werkzeug.eingabe),
  }))
}
