/**
 * Was auf der Seite „KI Assistent" gerade geschieht: die Antwort, die eben
 * entsteht, und was im Eingabefeld steht.
 *
 * Das liegt neben React und nicht in der Seite. Wer einen Auftrag gibt und
 * gleich zur Einkaufsliste wechselt, soll zurückkommen und die Antwort
 * vorfinden – und seinen angefangenen Text auch.
 */
import type { KiAktion, KiAuftrag, KiEintrag, KiStand, KiZeile } from '@manager/shared'
import { useSyncExternalStore } from 'react'

/** Eine Antwort, während sie entsteht. */
export interface KiLauf {
  frage: string
  dateien: KiEintrag['dateien']
  text: string
  /** Was gerade geschieht: „Sieht nach: Einkaufsliste". */
  schritt: string
  /** Die Kennungen der Karten; die Karten selbst stehen im Stand. */
  aktionen: string[]
}

export interface KiSitzung {
  entwurf: string
  lauf: KiLauf | null
  fehler: string
  /** Aus dem Android-Widget: geht los, sobald keine andere Antwort mehr entsteht. */
  auftrag: KiAuftrag | null
}

const DENKT = 'Denkt nach'
const LEER: KiSitzung = { entwurf: '', lauf: null, fehler: '', auftrag: null }

let sitzung = LEER
const zuhoerer = new Set<() => void>()

export function kiSitzung(): KiSitzung {
  return sitzung
}

export function aendereSitzung(aenderung: Partial<KiSitzung>): void {
  sitzung = { ...sitzung, ...aenderung }
  for (const rueckruf of zuhoerer) rueckruf()
}

/** Beim Abmelden: Das Gespräch gehört der Person und nicht dem Gerät. */
export function vergisSitzung(): void {
  aendereSitzung(LEER)
}

export function useKiSitzung(): KiSitzung {
  return useSyncExternalStore((rueckruf) => {
    zuhoerer.add(rueckruf)
    return () => zuhoerer.delete(rueckruf)
  }, kiSitzung)
}

export function neuerLauf(frage: string, dateien: KiLauf['dateien']): KiLauf {
  return { frage, dateien, text: '', schritt: DENKT, aktionen: [] }
}

/** Eine Zeile vom Server, angewandt auf das, was gerade zu sehen ist. */
export function sitzungNach(alt: KiSitzung, zeile: KiZeile): KiSitzung {
  // Wer sich später dazuschaltet, bekommt alles nochmals von vorne.
  if (zeile.art === 'frage') return { ...alt, lauf: neuerLauf(zeile.frage, zeile.dateien) }
  if (zeile.art === 'fertig') return { ...alt, lauf: null, fehler: '' }
  if (zeile.art === 'fehler') {
    // Steht die Frage im Gespräch, dann auch, was schiefging. Sonst kommt sie
    // zurück ins Feld – ausser dort steht inzwischen etwas Neues.
    if (zeile.eintrag) return { ...alt, lauf: null, fehler: '' }
    return {
      ...alt,
      entwurf: alt.entwurf || (alt.lauf?.frage ?? ''),
      lauf: null,
      fehler: zeile.grund === 'abgebrochen' || zeile.grund === 'aus' ? '' : zeile.fehler,
    }
  }

  const { lauf } = alt
  if (!lauf) return alt
  if (zeile.art === 'text') {
    const text = (zeile.neu ? '' : lauf.text) + zeile.text
    return { ...alt, lauf: { ...lauf, text, schritt: 'Schreibt' } }
  }
  if (zeile.art === 'schritt') return { ...alt, lauf: { ...lauf, schritt: zeile.text } }
  if (zeile.art === 'aktion') {
    const { id } = zeile.aktion
    if (lauf.aktionen.includes(id)) return alt
    return { ...alt, lauf: { ...lauf, aktionen: [...lauf.aktionen, id] } }
  }
  return alt
}

export function mitAktion(stand: KiStand, aktion: KiAktion): KiStand {
  const bekannt = stand.aktionen.some((alte) => alte.id === aktion.id)
  return {
    ...stand,
    aktionen: bekannt
      ? stand.aktionen.map((alte) => (alte.id === aktion.id ? aktion : alte))
      : [...stand.aktionen, aktion],
  }
}

/** Dieselbe Zeile, angewandt auf das gespeicherte Gespräch. */
export function standNach(stand: KiStand, zeile: KiZeile): KiStand {
  if (zeile.art === 'aktion') return mitAktion(stand, zeile.aktion)
  if (zeile.art !== 'fertig' && zeile.art !== 'fehler') return stand

  const { eintrag, verbrauch } = zeile
  return {
    ...stand,
    verbrauch,
    laeuft: false,
    ...(zeile.art === 'fehler' && zeile.aus ? { aus: zeile.aus } : {}),
    ...(eintrag
      ? {
          verlauf: [...stand.verlauf.filter((alt) => alt.id !== eintrag.id), eintrag],
          dateien: stand.dateien.filter(
            (datei) => !eintrag.dateien.some((verschickt) => verschickt.nr === datei.nr),
          ),
        }
      : {}),
  }
}
