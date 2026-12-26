/**
 * Übersetzt zwischen dem Text der KI und den Notizen der App.
 *
 * Die KI schreibt „- " für einen Listenpunkt und **so** für fett. Beides wird
 * zu echter Formatierung – sonst stünden die Zeichen in der Notiz. Ohne
 * Datenbank, damit es sich einzeln prüfen lässt.
 */
import {
  checklistFromNote,
  checklistToNote,
  docOfValue,
  normalizeForSearch,
  sortChecklist,
  toRichValue,
  type Note,
  type RichBlock,
  type RichRun,
  type RichValue,
} from '@manager/shared'

function laeufe(text: string): RichRun[] {
  return text
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((stueck) =>
      /^\*\*[^*]+\*\*$/.test(stueck) ? { t: stueck.slice(2, -2), b: true } : { t: stueck },
    )
}

export function bloeckeAus(text: string): RichBlock[] {
  return text
    .trim()
    .split('\n')
    .map((zeile) => {
      const ueberschrift = /^#{1,4}\s+(.*)$/.exec(zeile)
      if (ueberschrift) return { runs: [{ t: ueberschrift[1] as string, b: true }] }
      const punkt = /^(\s*)[-*•]\s+(.*)$/.exec(zeile)
      if (!punkt) return { runs: laeufe(zeile.trimEnd()) }
      const einzug = (punkt[1] as string).replace(/\t/g, '  ').length
      return { list: 1 + Math.min(3, Math.floor(einzug / 2)), runs: laeufe(punkt[2] as string) }
    })
}

export function neuerText(text: string): RichValue {
  return toRichValue({ blocks: bloeckeAus(text) })
}

/**
 * Den Text einer Notiz ersetzen. Eingefügte Dateien bleiben am Ende stehen:
 * Die KI sieht sie nur als Namen, und was im Text nicht mehr vorkommt, räumt
 * der Server nach einem Tag weg.
 */
export function ersetzterText(note: Pick<Note, 'body' | 'bodyRich'>, text: string): RichValue {
  const dateien = docOfValue({ text: note.body, rich: note.bodyRich }).blocks.filter(
    (block) => block.file,
  )
  return toRichValue({ blocks: [...bloeckeAus(text), ...dateien] })
}

/** Unten anfügen – was schon dasteht, behält seine Formatierung. */
export function ergaenzterText(note: Pick<Note, 'body' | 'bodyRich'>, text: string): RichValue {
  const { blocks } = docOfValue({ text: note.body, rich: note.bodyRich })
  const bisher = note.body.trim() ? blocks : []
  return toRichValue({ blocks: [...bisher, ...bloeckeAus(text)] })
}

export interface PunktAenderung {
  text: string
  aktion: 'hinzufuegen' | 'abhaken' | 'oeffnen' | 'entfernen'
}

/**
 * Punkte einer Checkliste ändern, gefunden über ihren Text. Zurück kommt der
 * neue Inhalt und was nicht zu finden war.
 */
export function geaenderteListe(
  note: Pick<Note, 'body' | 'bodyRich'>,
  aenderungen: readonly PunktAenderung[],
): { body: string; bodyRich: string | null; nichtGefunden: string[] } {
  let punkte = checklistFromNote(note.body, note.bodyRich)
  const nichtGefunden: string[] = []

  for (const { text, aktion } of aenderungen) {
    if (aktion === 'hinzufuegen') {
      punkte.push({ done: false, value: { text: text.replace(/\s+/g, ' '), rich: null } })
      continue
    }
    const gesucht = normalizeForSearch(text)
    const treffer = punkte.find((punkt) => normalizeForSearch(punkt.value.text) === gesucht)
    if (!treffer) nichtGefunden.push(text)
    else if (aktion === 'entfernen') punkte = punkte.filter((punkt) => punkt !== treffer)
    else treffer.done = aktion === 'abhaken'
  }

  return { ...checklistToNote(sortChecklist(punkte)), nichtGefunden }
}
