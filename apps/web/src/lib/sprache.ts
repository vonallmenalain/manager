/**
 * Diktieren in ein Textfeld, mit der Spracherkennung des Browsers.
 *
 * Es gibt sie in Chrome, Edge und Safari, nicht in Firefox. Die Umwandlung in
 * Text macht der Hersteller des Browsers; zur App kommt nur der Text.
 *
 * Die Browser verhalten sich verschieden: Android beendet nach jedem Satz und
 * liefert schon Gesagtes teils nochmals, Safari auf dem iPhone bleibt manchmal
 * ohne Meldung stehen.
 */

/** Nur, was hier gebraucht wird – TypeScript kennt diese Schnittstelle nicht. */
export interface Erkennung {
  lang: string
  interimResults: boolean
  continuous: boolean
  onstart: (() => void) | null
  onspeechstart: (() => void) | null
  onresult: ((ereignis: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((ereignis: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  abort: () => void
}
type Klasse = new () => Erkennung

const umgebung = globalThis as { SpeechRecognition?: Klasse; webkitSpeechRecognition?: Klasse }
const BrowserErkennung = umgebung.SpeechRecognition ?? umgebung.webkitSpeechRecognition

export const kannDiktieren = BrowserErkennung !== undefined

/** So lange ohne Lebenszeichen, dann ist Schluss. */
const STILLE_MS = 12_000

const TASTATUR = 'Tipp: Auch die Tastatur des Handys hat eine Mikrofon-Taste zum Diktieren.'
const MELDUNGEN: Record<string, string> = {
  'not-allowed': `Das Mikrofon ist für die App nicht freigegeben. Du kannst es in den Einstellungen des Browsers erlauben. ${TASTATUR}`,
  'service-not-allowed': `Die Spracherkennung ist auf diesem Gerät nicht verfügbar. ${TASTATUR}`,
  'audio-capture': 'Es wurde kein Mikrofon gefunden.',
  network: 'Die Spracherkennung braucht eine Internetverbindung.',
}
const NICHTS = `Es kam kein Text an. ${TASTATUR}`

/** Setzt die Stücke zusammen. Enthält eines den ganzen bisherigen Text nochmals, ersetzt es ihn. */
export function fuegeZusammen(stuecke: readonly string[]): string {
  const vergleich = (text: string): string =>
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
  return stuecke
    .map((stueck) => stueck.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .reduce((text, stueck) => {
      const bisher = vergleich(text)
      const neu = vergleich(stueck)
      return !text || neu === bisher || neu.startsWith(`${bisher} `) ? stueck : `${text} ${stueck}`
    }, '')
}

export interface Diktat {
  /** Hört auf. Danach kommt kein Text mehr an. */
  beende: () => void
}

export function diktiere(
  {
    beiText,
    beiEnde,
  }: {
    /** Bekommt jedes Mal alles, was seit dem Start gesprochen wurde. */
    beiText: (text: string) => void
    /** Schluss. Eine leere Meldung heisst: wie gewünscht. */
    beiEnde: (meldung: string) => void
  },
  {
    Klasse = BrowserErkennung,
    satzweise = /android/i.test(navigator.userAgent),
    stilleMs = STILLE_MS,
  }: { Klasse?: Klasse; satzweise?: boolean; stilleMs?: number } = {},
): Diktat {
  let fertigerText = ''
  let jetzt = ''
  let sprache = 'de-CH'
  let erkennung: Erkennung | null = null
  let wache: ReturnType<typeof setTimeout> | undefined
  let vorbei = false

  const schluss = (meldung: string): void => {
    if (vorbei) return
    vorbei = true
    clearTimeout(wache)
    try {
      erkennung?.abort()
    } catch {
      // Schon beendet.
    }
    beiEnde(meldung)
  }
  const lebt = (): void => {
    clearTimeout(wache)
    wache = setTimeout(() => schluss(fertigerText || jetzt ? '' : NICHTS), stilleMs)
  }

  const starte = (): void => {
    if (!Klasse) return schluss(MELDUNGEN['service-not-allowed'] ?? '')
    let fehler = ''
    jetzt = ''
    const diese = new Klasse()
    erkennung = diese
    diese.lang = sprache
    diese.interimResults = true
    diese.continuous = !satzweise
    const giltNoch = (): boolean => !vorbei && erkennung === diese

    diese.onstart = diese.onspeechstart = () => {
      if (giltNoch()) lebt()
    }
    diese.onresult = (ereignis) => {
      if (!giltNoch()) return
      lebt()
      jetzt = fuegeZusammen(Array.from(ereignis.results, (treffer) => treffer[0]?.transcript ?? ''))
      beiText([fertigerText, jetzt].filter(Boolean).join(' '))
    }
    diese.onerror = (ereignis) => {
      if (giltNoch()) fehler = ereignis.error
    }
    diese.onend = () => {
      if (!giltNoch()) return
      if (fehler === 'language-not-supported' && sprache === 'de-CH') {
        sprache = 'de-DE'
        return starte()
      }
      if (fehler && fehler !== 'no-speech') {
        return schluss(
          MELDUNGEN[fehler] ?? 'Die Spracherkennung ist fehlgeschlagen. Bitte nochmals versuchen.',
        )
      }
      const etwas = jetzt !== ''
      fertigerText = [fertigerText, jetzt].filter(Boolean).join(' ')
      // Satzweise: weiter zuhören, bis eine Pause ohne Text kommt.
      if (satzweise && etwas) return starte()
      schluss(fertigerText ? '' : NICHTS)
    }

    lebt()
    try {
      diese.start()
    } catch {
      schluss(fertigerText ? '' : (MELDUNGEN['service-not-allowed'] ?? ''))
    }
  }

  starte()
  return { beende: () => schluss('') }
}
