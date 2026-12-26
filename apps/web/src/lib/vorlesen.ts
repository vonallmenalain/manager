/**
 * Liest eine Antwort des KI Assistenten vor, mit der Sprachausgabe des Geräts.
 *
 * Kein Dienst im Netz: Eine Stimme auf dem Gerät hat Vorrang, damit der Text es
 * nicht verlässt. Nur wo es keine deutsche gibt, nimmt der Browser eine von
 * seinem Hersteller.
 */
import { liesText, type Zeile } from './kiText.ts'

// ---------------------------------------------------- Was gesprochen wird

const MONATE = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
]

function franken(betrag: string, rappen = ''): string {
  const ganze = betrag.replace(/\D/g, '')
  const rest = Number(rappen.replace(/\D/g, ''))
  if (Number(ganze) === 0 && rest > 0) return `${rest} Rappen`
  return rest > 0 ? `${ganze} Franken ${rest}` : `${ganze} Franken`
}

function datum(ganz: string, tag: string, monat: string, jahr?: string): string {
  const name = MONATE[Number(monat) - 1]
  return name ? [`${Number(tag)}.`, name, jahr].filter(Boolean).join(' ') : ganz
}

/** So geschrieben, wie man es sagt: „CHF 1'234.50" läse die Stimme sonst Zeichen für Zeichen vor. */
export function sprechbar(text: string): string {
  return (
    text
      .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}\u{200D}\u{20E3}]/gu, '')
      .replace(/[-–−]\s?(?=CHF\s?\d)|(?<=CHF\s?)[-–−]\s?(?=\d)/g, 'minus ')
      .replace(
        /(minus )?CHF\s?(minus )?(\d[\d'’]*)(?:\.(\d\d|[-–—]))?(?![\d.]*\d)/g,
        (_ganz, vorne = '', hinten = '', betrag: string, rappen?: string) =>
          `${vorne || hinten}${franken(betrag, rappen)}`,
      )
      .replace(/(?<![\d.])(\d[\d'’]*)(?:\.(\d\d))?\s?CHF\b/g, (_ganz, betrag: string, rappen?: string) =>
        franken(betrag, rappen),
      )
      .replace(/(?<![\d.])(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})(?!\d)/g, datum)
      .replace(/(?<![\d.])(\d{1,2})\.(\d{1,2})\.(?!\d)/g, (ganz, tag: string, monat: string) =>
        datum(ganz, tag, monat),
      )
      .replace(/(?<=\d)['’](?=\d{3})/g, '')
      // Der Dezimalpunkt heisst „Komma". Uhrzeiten wie 14.30 Uhr bleiben.
      .replace(/(?<![\d.])(\d+)\.(\d+)(?!\d|\.\d|\s?Uhr)/g, '$1,$2')
      .replace(/(?<=[\p{L}\d.])–(?=\d)/gu, ' bis ')
      .replace(/\s*→\s*/g, ', ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

const blank = (zeile: Zeile): string => sprechbar(zeile.map(({ text }) => text).join(''))

/** Etwa zwölf Sekunden: Nach fünfzehn verstummen einzelne Stimmen in Chrome mitten im Satz. */
const HOECHSTENS = 180

/** Ein Satzende, aber nicht nach „31." oder „z.B.". */
const SATZENDE =
  /(?<=[.!?…:;])(?<!(?:^|[^\d])\d{1,2}\.)(?<!\b(?:z\.\s?B|d\.\s?h|u\.\s?a|bzw|ca|inkl|exkl|Nr|Dr|St|usw)\.)\s+/u

/** Teilt an Satzenden. Ein überlanger Satz trennt sich am Komma, notfalls zwischen zwei Wörtern. */
function teile(text: string): string[] {
  const fasse = (stuecke: string[]): string[] =>
    stuecke.reduce<string[]>((bisher, stueck) => {
      const letztes = bisher.at(-1)
      if (letztes !== undefined && letztes.length + stueck.length < HOECHSTENS) {
        bisher[bisher.length - 1] = `${letztes} ${stueck}`
      } else {
        bisher.push(stueck)
      }
      return bisher
    }, [])
  const zuLang = (stueck: string): boolean => stueck.length > HOECHSTENS
  return fasse(
    text
      .split(SATZENDE)
      .flatMap((satz) => (zuLang(satz) ? fasse(satz.split(/(?<=,)\s+/)) : [satz]))
      .flatMap((stueck) => (zuLang(stueck) ? fasse(stueck.split(' ')) : [stueck])),
  )
}

/** Die Antwort als kurze Stücke, die nacheinander gesprochen werden. */
export function vorleseStuecke(markdown: string): string[] {
  return liesText(markdown)
    .flatMap((block): string[] => {
      if (block.art === 'titel') return [blank(block.text)]
      if (block.art === 'absatz') return block.zeilen.map(blank)
      if (block.art === 'liste') {
        return block.punkte.flatMap(({ text, unter }, nr) => [
          block.nummeriert ? `${block.beginn + nr}: ${blank(text)}` : blank(text),
          ...unter.map(blank),
        ])
      }
      // Eine Tabelle Zeile für Zeile: zuerst, worum es geht, dann jeder Wert mit seiner Spalte.
      const kopf = block.kopf.map(blank)
      return block.zeilen.map((zeile) =>
        zeile
          .map((zelle, spalte) => {
            const wert = blank(zelle)
            return wert && spalte > 0 && kopf[spalte] ? `${kopf[spalte]}: ${wert}` : wert
          })
          .filter(Boolean)
          .join(', '),
      )
    })
    .flatMap(teile)
    .filter((stueck) => /[\p{L}\d]/u.test(stueck))
}

// ------------------------------------------------------------ Sprechen

type Ausgabe = Pick<SpeechSynthesis, 'speak' | 'cancel' | 'getVoices' | 'speaking' | 'pending'>
type Stimme = Pick<SpeechSynthesisVoice, 'lang' | 'localService' | 'default' | 'name'>

const umgebung = globalThis as {
  speechSynthesis?: SpeechSynthesis
  SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance
}

export const kannVorlesen =
  umgebung.speechSynthesis !== undefined && umgebung.SpeechSynthesisUtterance !== undefined

// Chrome lädt die Stimmen erst auf die erste Frage hin. Beim Antippen sollen sie da sein.
umgebung.speechSynthesis?.getVoices()

export function waehleStimme<S extends Stimme>(stimmen: readonly S[]): S | null {
  const rang = (stimme: S): number =>
    (stimme.localService ? 4 : 0) +
    (stimme.default ? 2 : 0) +
    (/^de[-_](CH|DE)/i.test(stimme.lang) ? 1 : 0)
  return stimmen
    .filter((stimme) => /^de\b|^de_/i.test(stimme.lang))
    .reduce<S | null>((beste, stimme) => (!beste || rang(stimme) > rang(beste) ? stimme : beste), null)
}

/** So lange ohne einen Ton, dann kommt keiner mehr. */
const STUMM_MS = 8000
const STUMM =
  'Das Vorlesen hat nicht geklappt. Prüfe in den Einstellungen des Geräts, ob eine deutsche Stimme installiert ist.'

let laufend: (() => void) | null = null

/** Etwa bevor das Mikrofon zuhört: Es soll nicht die eigene Stimme mitschreiben. */
export function beendeVorlesen(): void {
  laufend?.()
}

/** Ob gerade gesprochen wird. Dann lädt sich die App nicht neu. */
export function liestVor(): boolean {
  return laufend !== null && umgebung.speechSynthesis?.speaking === true
}

/** Liest vor, eine Antwort aufs Mal. Gibt zurück, womit man es anhält. */
export function liesVor(
  markdown: string,
  /** Schluss. Eine leere Meldung heisst: zu Ende gelesen oder angehalten. */
  beiEnde: (meldung: string) => void,
  {
    ausgabe = umgebung.speechSynthesis,
    Aeusserung = umgebung.SpeechSynthesisUtterance,
    stummMs = STUMM_MS,
  }: {
    ausgabe?: Ausgabe
    Aeusserung?: typeof SpeechSynthesisUtterance
    stummMs?: number
  } = {},
): () => void {
  beendeVorlesen()
  let vorbei = false
  let wache: ReturnType<typeof setTimeout> | undefined

  const schluss = (meldung: string): void => {
    if (vorbei) return
    vorbei = true
    clearTimeout(wache)
    laufend = null
    if (ausgabe?.speaking || ausgabe?.pending) ausgabe.cancel()
    beiEnde(meldung)
  }
  const halteAn = (): void => schluss('')
  laufend = halteAn

  const stuecke = vorleseStuecke(markdown)
  if (!ausgabe || !Aeusserung || stuecke.length === 0) {
    schluss(stuecke.length === 0 ? '' : STUMM)
    return halteAn
  }

  const stimme = waehleStimme(ausgabe.getVoices())
  // Alle auf einmal in die Schlange des Browsers: So geht es ohne Lücke weiter,
  // auch wenn das Telefon die Seite im Hintergrund kaum mehr rechnen lässt.
  stuecke.forEach((stueck, nr) => {
    const aeusserung = new Aeusserung(stueck)
    aeusserung.lang = stimme?.lang.replace('_', '-') ?? 'de-DE'
    aeusserung.voice = stimme
    aeusserung.onstart = () => clearTimeout(wache)
    // Unterbrochen hat dann eine andere Seite oder App: Das ist kein Fehler.
    aeusserung.onerror = ({ error }) =>
      schluss(error === 'interrupted' || error === 'canceled' ? '' : STUMM)
    if (nr === stuecke.length - 1) aeusserung.onend = halteAn
    ausgabe.speak(aeusserung)
  })
  wache = setTimeout(() => schluss(STUMM), stummMs)
  return halteAn
}
