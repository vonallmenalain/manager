/**
 * Abfragen rund um die Notizen, die mehr als eine Route braucht: die App
 * (routes/notes.ts) und das Widget auf dem Startbildschirm (routes/widget.ts).
 * Wer eine Notiz sehen darf, soll an genau einer Stelle stehen.
 */
import {
  normalizeForSearch,
  NOTE_SORT_STEP,
  parseChecklist,
  type Bereich,
  type NoteKind,
} from '@manager/shared'
import { and, eq, isNull, min, or, type SQL } from 'drizzle-orm'

import { db } from '../db/index.js'
import { notes } from '../db/schema.js'

/**
 * Wer eine Notiz sehen darf: wer sie angelegt hat, und bei geteilten alle.
 *
 * Steht bewusst in jeder Abfrage, auch beim Ändern und Löschen. Sonst liesse
 * sich eine fremde Notiz über ihre Kennung erreichen, ohne dass sie je in
 * einer Liste aufgetaucht wäre.
 *
 * Eine Notiz der DocBase kommt immer geteilt an (`upsertNoteSchema`) und fällt
 * damit schon über `shared` an jeden, der die Sammlung öffnen darf – dort gibt
 * es kein „nur für mich", das hier noch einen eigenen Zweig bräuchte.
 */
export function visibleTo(userId: string): SQL {
  const condition = or(eq(notes.createdBy, userId), eq(notes.shared, true))
  if (!condition) throw new Error('Sichtbarkeitsbedingung fehlt')
  return condition
}

/**
 * Was noch nicht gelöscht ist. Eine gelöschte Notiz bleibt 30 Tage liegen,
 * damit „Rückgängig" sie zurückholen kann – sonst aber gibt es sie nicht: Sie
 * steht in keiner Liste und lässt sich nicht ändern.
 */
export function notDeleted(): SQL {
  return isNull(notes.deletedAt)
}

/**
 * Der durchsuchbare Text einer Notiz.
 *
 * Bei einer Checkliste ohne die Kästchen: Gesucht wird nach „Milch", nicht
 * nach „[x] Milch", und ein Suchfeld voller eckiger Klammern fände sonst
 * jede Liste.
 */
export function searchTextFor(kind: NoteKind, title: string, body: string): string {
  const text =
    kind === 'liste'
      ? parseChecklist(body)
          .map((item) => item.text)
          .join(' ')
      : body
  return normalizeForSearch(`${title} ${text}`)
}

/**
 * Der Platz für eine neue Notiz: vor allen anderen ihres Bereichs.
 *
 * Wer seine Notizen geordnet hat, findet die neue oben und schiebt sie von
 * dort, wohin sie gehört – unten zwischen lauter Altem fände er sie nicht.
 * Solange niemand verschoben hat, stehen alle auf 0, und die neue Notiz steht
 * ohnehin oben, weil sie die zuletzt bearbeitete ist.
 */
export async function topSortOrder(bereich: Bereich): Promise<number> {
  const rows = await db
    .select({ kleinste: min(notes.sortOrder) })
    .from(notes)
    .where(and(eq(notes.bereich, bereich), notDeleted()))
  const kleinste = rows[0]?.kleinste
  return kleinste === null || kleinste === undefined ? 0 : Math.min(0, kleinste - NOTE_SORT_STEP)
}
