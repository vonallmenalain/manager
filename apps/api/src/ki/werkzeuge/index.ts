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

// Die Reihenfolge bleibt immer gleich: Der Anbieter hält die Liste im
// Zwischenspeicher, und schon ein vertauschter Eintrag machte ihn wertlos.
export const WERKZEUGE: readonly Werkzeug[] = [
  ...EINKAUF_WERKZEUGE,
  ...NOTIZ_WERKZEUGE,
  ...DOKUMENT_WERKZEUGE,
  ...STAMMDATEN_WERKZEUGE,
  ...FINANZ_WERKZEUGE,
  ...HAUS_WERKZEUGE,
  ...HYPOTHEK_WERKZEUGE,
  ...PUTZHILFE_WERKZEUGE,
]

const NACH_NAME = new Map(WERKZEUGE.map((werkzeug) => [werkzeug.name, werkzeug]))

export function findeWerkzeug(name: string): Werkzeug | undefined {
  return NACH_NAME.get(name)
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

export const BESCHREIBUNGEN: readonly Beschreibung[] = WERKZEUGE.map((werkzeug) => ({
  name: werkzeug.name,
  description:
    werkzeug.art === 'schreiben' && werkzeug.heikel
      ? `${werkzeug.beschreibung} Braucht immer eine Bestätigung.`
      : werkzeug.beschreibung,
  input_schema: eingabeSchema(werkzeug.eingabe),
}))
