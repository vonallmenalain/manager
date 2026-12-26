/**
 * Liest die Antworten des KI Assistenten: ein kleiner Teil von Markdown.
 *
 * Heraus kommen Bausteine und kein HTML – gezeichnet werden sie von
 * `components/KiText.tsx`. Was in einer Antwort steht, kann aus einem fremden
 * Dokument stammen; als HTML eingesetzt wird davon nie etwas. Links und Bilder
 * gibt es nicht, von ihnen bleibt der Text.
 */

export interface TextStueck {
  text: string
  art?: 'fett' | 'kursiv' | 'code'
}
export type Zeile = TextStueck[]

export interface Punkt {
  text: Zeile
  unter: Zeile[]
}

export type Block =
  | { art: 'absatz'; zeilen: Zeile[] }
  | { art: 'titel'; text: Zeile }
  | { art: 'liste'; nummeriert: boolean; beginn: number; punkte: Punkt[] }
  | {
      art: 'tabelle'
      kopf: Zeile[]
      zeilen: Zeile[][]
      /** Je Spalte, ob sie rechts steht – Beträge und Anzahlen. */
      rechts: boolean[]
    }

/** `code`, **fett** und *kursiv*. */
const AUSZEICHNUNG =
  /`([^`]+)`|\*\*(\S(?:.*?\S)?)\*\*|(?<=^|[\s(„«])\*([^*\s](?:[^*]*[^*\s])?)\*(?=$|[\s).,;:!?"»])/g

export function liesZeile(roh: string): Zeile {
  const text = roh.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  const stuecke: Zeile = []
  let bisher = 0
  for (const treffer of text.matchAll(AUSZEICHNUNG)) {
    if (treffer.index > bisher) stuecke.push({ text: text.slice(bisher, treffer.index) })
    const [ganz, code, fett, kursiv] = treffer
    if (code) stuecke.push({ text: code, art: 'code' })
    else if (fett) stuecke.push({ text: fett, art: 'fett' })
    else stuecke.push({ text: kursiv ?? '', art: 'kursiv' })
    bisher = treffer.index + ganz.length
  }
  if (bisher < text.length) stuecke.push({ text: text.slice(bisher) })
  return stuecke
}

const PUNKT = /^(\s*)(?:[-*•]|(\d+)[.)])\s+(.*)$/
const TITEL = /^#{1,6}\s+/
const STRICH = /^\s*(-{3,}|\*{3,})\s*$/

const istTabelle = (zeile = ''): boolean => /^\s*\|.*\|\s*$/.test(zeile)
const istTrenner = (zeile = ''): boolean =>
  istTabelle(zeile) && /^[\s|:-]+$/.test(zeile) && zeile.includes('-')
const zellen = (zeile: string): string[] =>
  zeile
    .trim()
    .slice(1, -1)
    .split('|')
    .map((zelle) => zelle.trim())
/** Beträge und Anzahlen stehen rechts, Jahre nicht. */
const istZahl = (text: string): boolean =>
  /^(CHF\s*)?[-–+−]?\s*(CHF\s*)?\d[\d'’]*([.,]\d+)?\s*(%|CHF|kWh|m³|h)?$/.test(text) &&
  !/^(19|20)\d\d$/.test(text)

function liesTabelle(zeilen: string[]): Block {
  const kopf = zellen(zeilen[0] ?? '')
  const koerper = zeilen.slice(2).map(zellen)
  return {
    art: 'tabelle',
    kopf: kopf.map(liesZeile),
    zeilen: koerper.map((zeile) => kopf.map((_, spalte) => liesZeile(zeile[spalte] ?? ''))),
    rechts: kopf.map((_, spalte) => {
      const werte = koerper.map((zeile) => (zeile[spalte] ?? '').replaceAll('**', '')).filter(Boolean)
      return werte.length > 0 && werte.every(istZahl)
    }),
  }
}

export function liesText(markdown: string): Block[] {
  const zeilen = markdown.replace(/\r/g, '').split('\n')
  const bloecke: Block[] = []
  let absatz: Zeile[] = []
  const schliesse = (): void => {
    if (absatz.length > 0) bloecke.push({ art: 'absatz', zeilen: absatz })
    absatz = []
  }

  for (let i = 0; i < zeilen.length; i += 1) {
    const zeile = zeilen[i] ?? ''
    const punkt = PUNKT.exec(zeile)

    if (istTabelle(zeile) && istTrenner(zeilen[i + 1])) {
      schliesse()
      const start = i
      while (istTabelle(zeilen[i + 1])) i += 1
      bloecke.push(liesTabelle(zeilen.slice(start, i + 1)))
    } else if (STRICH.test(zeile) || !zeile.trim()) {
      schliesse()
    } else if (punkt) {
      schliesse()
      const punkte: Punkt[] = []
      for (; i < zeilen.length && (zeilen[i] ?? '').trim(); i += 1) {
        const roh = zeilen[i] ?? ''
        const [, einzug, , text = ''] = PUNKT.exec(roh) ?? []
        const letzter = punkte.at(-1)
        // Eingerückte Punkte und Fortsetzungszeilen gehören zum Punkt davor.
        if (einzug !== undefined && (!einzug || !letzter)) {
          punkte.push({ text: liesZeile(text), unter: [] })
        } else if (einzug !== undefined) {
          letzter?.unter.push(liesZeile(text))
        } else if (/^\s/.test(roh)) {
          letzter?.text.push({ text: ' ' }, ...liesZeile(roh.trim()))
        } else {
          break
        }
      }
      i -= 1
      bloecke.push({
        art: 'liste',
        nummeriert: punkt[2] !== undefined,
        beginn: Number(punkt[2] ?? 1),
        punkte,
      })
    } else if (TITEL.test(zeile)) {
      schliesse()
      bloecke.push({ art: 'titel', text: liesZeile(zeile.replace(TITEL, '')) })
    } else {
      absatz.push(liesZeile(zeile.trim()))
    }
  }
  schliesse()
  return bloecke
}
