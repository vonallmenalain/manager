import { abschnitte, type DokBlock, type Dokument, type DokZeile } from '@manager/shared'
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib'

/**
 * Setzt ein Dokument (siehe dokument.ts im Shared-Paket) als PDF.
 *
 * Bewusst schlicht: A4 hoch, Helvetica, schwarz auf weiss – so sieht eine
 * Lohnabrechnung aus, die man ausdruckt und abheftet. Die Standardschriften
 * stecken in jedem PDF-Betrachter; eingebettet wird nichts, und die Datei
 * bleibt bei ein paar Kilobyte.
 *
 * Umgebrochen wird zwischen zwei Abschnitten (Überschrift samt Text), nicht
 * mitten in einem – wie in der Druckansicht. Eine Seitenzahl steht nur, wo es
 * mehr als eine Seite gibt.
 *
 * Die Standardschriften kennen nur den westeuropäischen Zeichensatz
 * (WinAnsi). Was darin fehlt, wird ersetzt statt abzustürzen – ein Name mit
 * einem kyrillischen Buchstaben soll die Lohnabrechnung nicht verhindern.
 */

const SEITE = { breite: 595.28, hoehe: 841.89 }
const RAND = { links: 62, rechts: 56, oben: 56, unten: 70 }
const BREITE = SEITE.breite - RAND.links - RAND.rechts

const SCHWARZ = rgb(0.1, 0.1, 0.12)
const GRAU = rgb(0.42, 0.43, 0.47)
const LINIE = rgb(0.78, 0.79, 0.82)

const GROESSE = { text: 10, klein: 8.5, titel: 17, ueberschrift: 11.5, fuss: 8 }
const ZEILE = 1.38

/** Platz für Text auf einer ganzen Seite. */
const SATZHOEHE = SEITE.hoehe - RAND.oben - RAND.unten

type TabellenBlock = Extract<DokBlock, { typ: 'tabelle' }>

interface Spalte {
  text: string
  rechts?: boolean
  x: number
  breite: number
}

interface Schriften {
  normal: PDFFont
  fett: PDFFont
}

/** Zeichen, die WinAnsi nicht kennt, aber eine naheliegende Entsprechung haben. */
const ERSATZ: Record<string, string> = {
  ' ': ' ', // schmales geschütztes Leerzeichen, etwa aus toLocaleString
  ' ': ' ',
  '‑': '-',
  '−': '-',
  '‐': '-',
  '′': "'",
  '″': '"',
  '≤': '<=',
  '≥': '>=',
  '→': '->',
  '✓': 'x',
}

function zeichensatz(font: PDFFont): Set<number> {
  return new Set(font.getCharacterSet())
}

export async function dokumentAlsPdf(dokument: Dokument, datum: Date): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false })
  pdf.setTitle(dokument.titel)
  pdf.setLanguage('de-CH')
  pdf.setCreator('Manager')
  pdf.setProducer('Manager')
  // Ein festes Datum statt „jetzt": Dasselbe Dokument ergibt so Byte für Byte
  // dieselbe Datei, und die Ablage erkennt sie als schon vorhanden.
  pdf.setCreationDate(datum)
  pdf.setModificationDate(datum)

  const schriften: Schriften = {
    normal: await pdf.embedFont(StandardFonts.Helvetica),
    fett: await pdf.embedFont(StandardFonts.HelveticaBold),
  }
  const erlaubt = zeichensatz(schriften.normal)
  const sauber = (text: string): string =>
    [...text.normalize('NFC')]
      .map((zeichen) => {
        if (erlaubt.has(zeichen.codePointAt(0) ?? 0)) return zeichen
        if (zeichen === '\n') return zeichen
        const ersatz = ERSATZ[zeichen]
        if (ersatz !== undefined) return ersatz
        // Akzente abstreifen, die WinAnsi nicht hat (ő → o), sonst ein Fragezeichen.
        const basis = zeichen.normalize('NFD').replace(/\p{M}/gu, '')
        return [...basis].every((b) => erlaubt.has(b.codePointAt(0) ?? 0)) && basis ? basis : '?'
      })
      .join('')

  const satz = new Setzer(pdf, schriften, sauber)
  for (const abschnitt of abschnitte(dokument.bloecke)) satz.abschnitt(abschnitt)
  satz.fusszeilen(dokument.fuss ? sauber(dokument.fuss) : '')

  return pdf.save({ useObjectStreams: true })
}

class Setzer {
  private readonly pdf: PDFDocument
  private readonly schrift: Schriften
  private readonly sauber: (text: string) => string
  private readonly seiten: PDFPage[] = []
  private seite: PDFPage
  private y: number

  // Ohne Parameter-Eigenschaften: Die Tests laufen mit Node direkt, und das
  // entfernt nur Typen – Syntax, die Code erzeugt, kennt es nicht.
  constructor(pdf: PDFDocument, schrift: Schriften, sauber: (text: string) => string) {
    this.pdf = pdf
    this.schrift = schrift
    this.sauber = sauber
    this.seite = this.neueSeite()
    this.y = SEITE.hoehe - RAND.oben
  }

  private neueSeite(): PDFPage {
    const seite = this.pdf.addPage([SEITE.breite, SEITE.hoehe])
    this.seiten.push(seite)
    this.seite = seite
    this.y = SEITE.hoehe - RAND.oben
    return seite
  }

  /** Platz für `hoehe` Punkte – sonst eine neue Seite. */
  private platz(hoehe: number): void {
    if (this.y - hoehe < RAND.unten) this.neueSeite()
  }

  private obenAufSeite(): boolean {
    return this.y >= SEITE.hoehe - RAND.oben
  }

  private text(text: string, x: number, groesse: number, font: PDFFont, farbe = SCHWARZ): void {
    this.seite.drawText(text, { x, y: this.y - groesse, size: groesse, font, color: farbe })
  }

  private linie(y: number, x1 = RAND.links, x2 = RAND.links + BREITE, dicke = 0.6): void {
    this.seite.drawLine({
      start: { x: x1, y },
      end: { x: x2, y },
      thickness: dicke,
      color: LINIE,
    })
  }

  /** Bricht Text auf die Breite um – an Leerzeichen, notfalls mitten im Wort. */
  private umbrechen(rohtext: string, font: PDFFont, groesse: number, breite: number): string[] {
    const zeilen: string[] = []
    for (const absatz of this.sauber(rohtext).split('\n')) {
      let zeile = ''
      for (const wort of absatz.split(/ +/)) {
        const versuch = zeile ? `${zeile} ${wort}` : wort
        if (font.widthOfTextAtSize(versuch, groesse) <= breite) {
          zeile = versuch
          continue
        }
        if (zeile) zeilen.push(zeile)
        // Ein Wort, das allein zu breit ist (eine IBAN in einer schmalen Spalte).
        let rest = wort
        while (font.widthOfTextAtSize(rest, groesse) > breite && rest.length > 1) {
          let n = rest.length - 1
          while (n > 1 && font.widthOfTextAtSize(rest.slice(0, n), groesse) > breite) n -= 1
          zeilen.push(rest.slice(0, n))
          rest = rest.slice(n)
        }
        zeile = rest
      }
      zeilen.push(zeile)
    }
    return zeilen
  }

  /**
   * Ein Abschnitt, der nicht mehr ganz auf die Seite passt, beginnt auf der
   * nächsten. Ist er allein länger als eine Seite, wird er umgebrochen, wo
   * die Seite voll ist – eine halb leere Seite davor brächte nichts.
   */
  abschnitt(bloecke: DokBlock[]): void {
    if (bloecke.length > 1 && !this.obenAufSeite()) {
      const hoehe = bloecke.reduce((summe, block) => summe + this.hoehe(block), 0)
      if (this.y - hoehe < RAND.unten && hoehe <= SATZHOEHE) this.neueSeite()
    }
    bloecke.forEach((block, i) => this.block(block, bloecke[i + 1]))
  }

  /**
   * Wie viel Platz ein Block braucht – gerechnet wie beim Setzen unten, ohne
   * den Abstand danach, der am Seitenende nicht stört.
   */
  private hoehe(block: DokBlock): number {
    switch (block.typ) {
      case 'kopf':
        return Math.max(block.links.length, block.rechts.length) * GROESSE.text * ZEILE
      case 'titel': {
        const titel = this.umbrechen(block.text, this.schrift.fett, GROESSE.titel, BREITE).length
        const unter = block.unter
          ? this.umbrechen(block.unter, this.schrift.normal, GROESSE.text, BREITE).length
          : 0
        return titel * GROESSE.titel * 1.25 + (unter ? 2 + unter * GROESSE.text * ZEILE : 0)
      }
      case 'ueberschrift':
        return 10 + GROESSE.ueberschrift * 1.6
      case 'absatz': {
        const stil = block.stil ?? 'normal'
        const groesse = stil === 'klein' ? GROESSE.klein : GROESSE.text
        const font = stil === 'stark' ? this.schrift.fett : this.schrift.normal
        return this.umbrechen(block.text, font, groesse, BREITE).length * groesse * ZEILE
      }
      case 'tabelle': {
        const spalten = this.spalten(block)
        const kopf = this.mitKopf(block) ? GROESSE.klein * ZEILE + 6 : 0
        return block.zeilen.reduce(
          (summe, zeile) => summe + this.zeilenHoehe(zeile, spalten) + (zeile.linie ? 5 : 0),
          kopf,
        )
      }
      case 'unterschriften':
        return 18 + 120
    }
  }

  block(block: DokBlock, naechster: DokBlock | undefined): void {
    switch (block.typ) {
      case 'kopf':
        return this.kopf(block.links, block.rechts)
      case 'titel':
        return this.titel(block.text, block.unter)
      case 'ueberschrift':
        return this.ueberschrift(block.text, naechster)
      case 'absatz':
        return this.absatz(block.text, block.stil ?? 'normal')
      case 'tabelle':
        return this.tabelle(block)
      case 'unterschriften':
        return this.unterschriften(block.ortDatum, block.felder)
    }
  }

  private kopf(links: string[], rechts: string[]): void {
    const groesse = GROESSE.text
    const zeilenHoehe = groesse * ZEILE
    const spalte = BREITE * 0.56
    const start = this.y
    links.forEach((zeile, i) => {
      this.y = start - i * zeilenHoehe
      this.text(this.sauber(zeile), RAND.links, groesse, i === 0 ? this.schrift.fett : this.schrift.normal)
    })
    rechts.forEach((zeile, i) => {
      this.y = start - i * zeilenHoehe
      this.text(
        this.sauber(zeile),
        RAND.links + spalte,
        groesse,
        i === 0 ? this.schrift.fett : this.schrift.normal,
      )
    })
    this.y = start - Math.max(links.length, rechts.length) * zeilenHoehe - 30
  }

  private titel(text: string, unter: string | undefined): void {
    this.platz(60)
    const zeilen = this.umbrechen(text, this.schrift.fett, GROESSE.titel, BREITE)
    for (const zeile of zeilen) {
      this.text(zeile, RAND.links, GROESSE.titel, this.schrift.fett)
      this.y -= GROESSE.titel * 1.25
    }
    if (unter) {
      this.y -= 2
      for (const zeile of this.umbrechen(unter, this.schrift.normal, GROESSE.text, BREITE)) {
        this.text(zeile, RAND.links, GROESSE.text, this.schrift.normal, GRAU)
        this.y -= GROESSE.text * ZEILE
      }
    }
    this.y -= 14
  }

  private ueberschrift(text: string, naechster: DokBlock | undefined): void {
    // Eine Überschrift allein am Seitenende ist nutzlos: Sie braucht mindestens
    // ein paar Zeilen von dem, was folgt, auf derselben Seite.
    const folgt = naechster?.typ === 'tabelle' ? 70 : 45
    if (!this.obenAufSeite()) this.y -= 10
    this.platz(GROESSE.ueberschrift * 1.6 + folgt)
    this.text(this.sauber(text), RAND.links, GROESSE.ueberschrift, this.schrift.fett)
    this.y -= GROESSE.ueberschrift * 1.6
  }

  private absatz(text: string, stil: 'normal' | 'stark' | 'klein'): void {
    const groesse = stil === 'klein' ? GROESSE.klein : GROESSE.text
    const font = stil === 'stark' ? this.schrift.fett : this.schrift.normal
    const farbe = stil === 'klein' ? GRAU : SCHWARZ
    const zeilenHoehe = groesse * ZEILE
    for (const zeile of this.umbrechen(text, font, groesse, BREITE)) {
      this.platz(zeilenHoehe)
      this.text(zeile, RAND.links, groesse, font, farbe)
      this.y -= zeilenHoehe
    }
    this.y -= stil === 'klein' ? 4 : 7
  }

  private spalten(block: TabellenBlock): Spalte[] {
    const anteile = block.spalten.reduce((summe, spalte) => summe + spalte.anteil, 0)
    const luecke = 10
    let x = RAND.links
    const spalten = block.spalten.map((spalte) => {
      const breite = (BREITE * spalte.anteil) / anteile
      const eintrag = { ...spalte, x, breite: breite - luecke }
      x += breite
      return eintrag
    })
    // Die letzte Spalte endet bündig am rechten Rand.
    const letzte = spalten.at(-1)
    if (letzte) letzte.breite += luecke
    return spalten
  }

  private mitKopf(block: TabellenBlock): boolean {
    return !block.ohneKopf && block.spalten.some((spalte) => spalte.text)
  }

  private zellen(zeile: DokZeile, spalten: Spalte[]): string[][] {
    const font = zeile.stil === 'stark' ? this.schrift.fett : this.schrift.normal
    return spalten.map((spalte, i) => this.umbrechen(zeile.zellen[i] ?? '', font, GROESSE.text, spalte.breite))
  }

  private zeilenHoehe(zeile: DokZeile, spalten: Spalte[]): number {
    const zellen = this.zellen(zeile, spalten)
    return Math.max(1, ...zellen.map((z) => z.length)) * GROESSE.text * ZEILE + 3
  }

  private tabelle(block: TabellenBlock): void {
    const spalten = this.spalten(block)
    const groesse = GROESSE.text
    const zeilenHoehe = groesse * ZEILE
    const kopfGroesse = GROESSE.klein

    const zeichneKopf = () => {
      if (!this.mitKopf(block)) return
      this.platz(kopfGroesse * ZEILE + zeilenHoehe + 6)
      for (const spalte of spalten) {
        const text = this.sauber(spalte.text)
        const breite = this.schrift.fett.widthOfTextAtSize(text, kopfGroesse)
        const xPos = spalte.rechts ? spalte.x + spalte.breite - breite : spalte.x
        this.text(text, xPos, kopfGroesse, this.schrift.fett, GRAU)
      }
      this.y -= kopfGroesse * ZEILE + 2
      this.linie(this.y, RAND.links, RAND.links + BREITE, 0.8)
      this.y -= 4
    }

    zeichneKopf()
    for (const zeile of block.zeilen) {
      const font = zeile.stil === 'stark' ? this.schrift.fett : this.schrift.normal
      const farbe = zeile.stil === 'gedaempft' ? GRAU : SCHWARZ
      const zellen = this.zellen(zeile, spalten)
      const hoehe = Math.max(1, ...zellen.map((z) => z.length)) * zeilenHoehe + 3
      const linie = zeile.linie ? 5 : 0
      if (this.y - hoehe - linie < RAND.unten) {
        this.neueSeite()
        zeichneKopf()
      }
      if (zeile.linie) {
        this.y -= 2
        this.linie(this.y)
        this.y -= 3
      }
      const start = this.y
      zellen.forEach((zeilen, i) => {
        const spalte = spalten[i]
        if (!spalte) return
        zeilen.forEach((text, j) => {
          this.y = start - j * zeilenHoehe
          const breite = font.widthOfTextAtSize(text, groesse)
          const xPos = spalte.rechts ? spalte.x + spalte.breite - breite : spalte.x
          this.text(text, xPos, groesse, font, farbe)
        })
      })
      this.y = start - hoehe
    }
    this.y -= 8
  }

  private unterschriften(ortDatum: string, felder: string[]): void {
    this.y -= 18
    this.platz(120)
    const breite = (BREITE - 30 * (felder.length - 1)) / Math.max(1, felder.length)

    this.text(this.sauber(ortDatum), RAND.links, GROESSE.text, this.schrift.normal)
    const ortBreite = this.schrift.normal.widthOfTextAtSize(this.sauber(ortDatum), GROESSE.text)
    this.linie(this.y - GROESSE.text - 1, RAND.links + ortBreite + 6, RAND.links + breite, 0.8)
    this.y -= 62

    felder.forEach((feld, i) => {
      const x = RAND.links + i * (breite + 30)
      this.linie(this.y, x, x + breite, 0.8)
      const zeilen = this.umbrechen(feld, this.schrift.normal, GROESSE.klein, breite)
      zeilen.forEach((zeile, j) => {
        this.seite.drawText(zeile, {
          x,
          y: this.y - 12 - j * GROESSE.klein * ZEILE,
          size: GROESSE.klein,
          font: this.schrift.normal,
          color: GRAU,
        })
      })
    })
    this.y -= 40
  }

  fusszeilen(fuss: string): void {
    const total = this.seiten.length
    this.seiten.forEach((seite, i) => {
      const y = RAND.unten - 34
      seite.drawLine({
        start: { x: RAND.links, y: y + 12 },
        end: { x: RAND.links + BREITE, y: y + 12 },
        thickness: 0.5,
        color: LINIE,
      })
      if (fuss) {
        seite.drawText(fuss, { x: RAND.links, y, size: GROESSE.fuss, font: this.schrift.normal, color: GRAU })
      }
      if (total < 2) return
      const nummer = `Seite ${i + 1} von ${total}`
      const breite = this.schrift.normal.widthOfTextAtSize(nummer, GROESSE.fuss)
      seite.drawText(nummer, {
        x: RAND.links + BREITE - breite,
        y,
        size: GROESSE.fuss,
        font: this.schrift.normal,
        color: GRAU,
      })
    })
  }
}

