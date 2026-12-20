/**
 * QR-Codes in einem Dokument finden – samt Inhalt und Lage auf der Seite.
 *
 * Briefe tragen immer öfter einen QR-Code statt einer langen Adresse: die
 * Umfrage, das Kundenportal, die Anmeldung. Auf dem Papier scannt man ihn mit
 * dem Handy – im Manager liegt er schon im Handy, und ein Code auf dem
 * Bildschirm lässt sich mit demselben Handy nicht scannen. Also liest ihn der
 * Server einmal, und die App macht daraus einen Link zum Antippen.
 *
 * Gelesen wird mit zxing-cpp, als WebAssembly (zxing-wasm): kein zusätzliches
 * Systempaket im Image, keine native Erweiterung, die für das NAS eigens
 * gebaut werden müsste. Die WASM-Datei liegt im Paket und wird von dort
 * geladen – nie aus dem Netz.
 *
 * PDFs werden dafür Seite für Seite gerastert, wie bei der Texterkennung. Ein
 * PDF mit Textebene muss das auch: Der Text steht darin, der Code aber ist ein
 * Bild.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import type { QrFund } from '@manager/shared'
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'

const run = promisify(execFile)

/** Wie bei der Vorschau: mehr Seiten braucht kein Haushaltsdokument. */
const MAX_SEITEN = 25

/**
 * 200 dpi wie bei der Texterkennung. Ein QR-Code von einem Zentimeter hat
 * dann rund 80 Punkte – mehr als genug, auch für einen dicht beschriebenen.
 */
const RASTER_DPI = 200
const RASTER_TIMEOUT_MS = 120_000

/** Mehr Codes auf einer Seite sind kein Brief mehr, sondern ein Etikettenbogen. */
const MAX_CODES_PRO_SEITE = 8

/** Formate, die der Leser selbst öffnen kann. HEIC und TIFF gehören nicht dazu. */
const LESBARE_BILDER = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/bmp'])

let modul: Promise<unknown> | null = null

/**
 * Lädt das WebAssembly-Modul einmal, aus dem Paket selbst.
 *
 * Ohne `wasmBinary` holte zxing-wasm die Datei von einem CDN. Auf dem NAS
 * wäre das ein Aufruf ins Internet bei jedem Start – und ohne Verbindung
 * gäbe es keine QR-Codes.
 */
function modulBereit(): Promise<unknown> {
  modul ??= (async () => {
    const pfad = createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm')
    const datei = await readFile(pfad)
    return prepareZXingModule({
      overrides: {
        wasmBinary: datei.buffer.slice(datei.byteOffset, datei.byteOffset + datei.byteLength),
      },
      fireImmediately: true,
    })
  })().catch((error: unknown) => {
    // Beim nächsten Mal von vorn versuchen, statt den Fehler ewig zu behalten.
    modul = null
    throw error
  })
  return modul
}

/** Liest die QR-Codes eines Bildes. Die Seite wird mitgegeben, für die Antwort. */
export async function qrAusBild(bytes: Uint8Array, seite: number): Promise<QrFund[]> {
  await modulBereit()
  const ergebnisse = await readBarcodes(bytes, {
    formats: ['QRCode', 'MicroQRCode'],
    tryHarder: true,
    maxNumberOfSymbols: MAX_CODES_PRO_SEITE,
  })

  const masse = bildMasse(bytes)
  const ausrichtung = exifAusrichtung(bytes)
  const funde: QrFund[] = []
  for (const ergebnis of ergebnisse) {
    const text = ergebnis.text.trim()
    if (!ergebnis.isValid || !text) continue
    const { topLeft, topRight, bottomRight, bottomLeft } = ergebnis.position
    funde.push({
      seite,
      text,
      lage: masse ? lageAusEcken([topLeft, topRight, bottomRight, bottomLeft], masse, ausrichtung) : null,
    })
  }
  return funde
}

/**
 * Alle QR-Codes eines Dokuments, Seite für Seite.
 *
 * Für Dateien ohne Bild – Word, Excel, Text – eine leere Liste: Dort gibt es
 * nichts zu finden, und das ist eine Antwort, kein Fehler.
 */
export async function qrCodesLesen(absolutePath: string, mimeType: string): Promise<QrFund[]> {
  if (mimeType === 'application/pdf') return qrAusPdf(absolutePath)
  if (LESBARE_BILDER.has(mimeType)) return qrAusBild(await readFile(absolutePath), 1)
  return []
}

async function qrAusPdf(absolutePath: string): Promise<QrFund[]> {
  const arbeit = await mkdtemp(join(tmpdir(), 'manager-qr-'))
  try {
    // Graustufen genügen dem Leser und halten die Bilder klein.
    await run(
      'pdftoppm',
      ['-r', String(RASTER_DPI), '-gray', '-png', '-f', '1', '-l', String(MAX_SEITEN), absolutePath, join(arbeit, 'seite')],
      { timeout: RASTER_TIMEOUT_MS },
    )

    // pdftoppm nummeriert mit so vielen Stellen, wie die Seitenzahl braucht
    // (seite-1.png oder seite-01.png) – die Nummer steht deshalb im Namen.
    const seiten = (await readdir(arbeit))
      .map((name) => ({ name, nummer: Number(/-(\d+)\.png$/.exec(name)?.[1]) }))
      .filter((seite) => Number.isInteger(seite.nummer) && seite.nummer > 0)
      .sort((a, b) => a.nummer - b.nummer)

    const funde: QrFund[] = []
    for (const seite of seiten) {
      funde.push(...(await qrAusBild(await readFile(join(arbeit, seite.name)), seite.nummer)))
    }
    return funde
  } finally {
    await rm(arbeit, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// Wo der Code auf der Seite steht – die reine Rechnung
//
// Gespeichert wird die Lage in Anteilen der Seite (0 bis 1) und so, wie die
// Seite **angezeigt** wird. Damit passt sie auf jede Darstellung derselben
// Seite: das gerasterte Vorschaubild mit 1400 Punkten genauso wie das Blatt
// mit 200 dpi, auf dem der Code gefunden wurde.
//
// „Wie angezeigt" ist bei Fotos nicht dasselbe wie „wie gespeichert". Eine
// Handykamera legt das Bild oft quer ab und vermerkt nur in den EXIF-Daten,
// dass es gedreht gehört. Der Browser dreht es beim Anzeigen, der QR-Leser
// dagegen sieht die Pixel, wie sie in der Datei stehen. Ohne Umrechnung läge
// die Markierung dann neben dem Code.
//
// Bewusst in dieser Datei und nicht in einer eigenen: `node --test` lädt die
// Quelltexte ohne Bündler, und ein lokaler Import auf `.js` fände dort keine
// Datei.
// ---------------------------------------------------------------------------

export interface Punkt {
  x: number
  y: number
}

/** Lage auf der Seite, in Anteilen der angezeigten Breite und Höhe. */
export interface Lage {
  x: number
  y: number
  breite: number
  hoehe: number
}

/**
 * Breite und Höhe eines Bildes, aus dem Kopf der Datei gelesen.
 *
 * PNG, JPEG, GIF und BMP – dieselben Formate, die der QR-Leser versteht. Für
 * alles andere `null`; dann gibt es den Inhalt des Codes, aber keine Lage.
 */
export function bildMasse(bytes: Uint8Array): { breite: number; hoehe: number } | null {
  const daten = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  // PNG: Signatur, dann der IHDR-Block mit Breite und Höhe.
  if (bytes.length >= 24 && daten.getUint32(0) === 0x89504e47 && daten.getUint32(12) === 0x49484452) {
    return gueltig(daten.getUint32(16), daten.getUint32(20))
  }

  // GIF: „GIF8", Breite und Höhe in Little Endian.
  if (bytes.length >= 10 && daten.getUint32(0) === 0x47494638) {
    return gueltig(daten.getUint16(6, true), daten.getUint16(8, true))
  }

  // BMP: „BM", der Kopf ab Byte 14. Eine negative Höhe heisst nur „von oben".
  if (bytes.length >= 26 && daten.getUint16(0) === 0x424d) {
    return gueltig(Math.abs(daten.getInt32(18, true)), Math.abs(daten.getInt32(22, true)))
  }

  // JPEG: die Abschnitte durchgehen bis zu dem, der den Bildaufbau beschreibt.
  if (bytes.length >= 4 && daten.getUint16(0) === 0xffd8) {
    let stelle = 2
    while (stelle + 9 < bytes.length) {
      if (bytes[stelle] !== 0xff) return null
      const marke = bytes[stelle + 1] ?? 0
      // Füllbytes zwischen zwei Abschnitten.
      if (marke === 0xff) {
        stelle += 1
        continue
      }
      // SOF0 bis SOF15, ohne DHT (C4), JPG (C8) und DAC (CC).
      if (marke >= 0xc0 && marke <= 0xcf && marke !== 0xc4 && marke !== 0xc8 && marke !== 0xcc) {
        return gueltig(daten.getUint16(stelle + 7), daten.getUint16(stelle + 5))
      }
      stelle += 2 + daten.getUint16(stelle + 2)
    }
  }

  return null
}

function gueltig(breite: number, hoehe: number): { breite: number; hoehe: number } | null {
  return breite > 0 && hoehe > 0 ? { breite, hoehe } : null
}

/**
 * Die EXIF-Ausrichtung eines JPEG (1 bis 8), oder 1, wenn keine vermerkt ist.
 *
 * 1 heisst „steht richtig", 6 das häufige „um 90° nach rechts drehen" eines
 * hochkant gehaltenen Handys. Die übrigen spiegeln oder drehen anders.
 */
export function exifAusrichtung(bytes: Uint8Array): number {
  const daten = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 4 || daten.getUint16(0) !== 0xffd8) return 1

  let stelle = 2
  while (stelle + 4 <= bytes.length) {
    if (bytes[stelle] !== 0xff) return 1
    const marke = bytes[stelle + 1] ?? 0
    // Mit dem Bildinhalt (SOS) kommen keine Metadaten mehr.
    if (marke === 0xda) return 1
    const laenge = daten.getUint16(stelle + 2)

    // APP1 mit „Exif\0\0".
    if (marke === 0xe1 && laenge >= 16 && daten.getUint32(stelle + 4) === 0x45786966) {
      return ausrichtungAusTiff(daten, stelle + 10, stelle + 2 + laenge)
    }
    stelle += 2 + laenge
  }
  return 1
}

/** Liest das Feld 0x0112 aus dem ersten Verzeichnis der TIFF-Struktur. */
function ausrichtungAusTiff(daten: DataView, anfang: number, ende: number): number {
  if (ende > daten.byteLength || anfang + 8 > ende) return 1
  const reihenfolge = daten.getUint16(anfang)
  if (reihenfolge !== 0x4949 && reihenfolge !== 0x4d4d) return 1
  const klein = reihenfolge === 0x4949

  const verzeichnis = anfang + daten.getUint32(anfang + 4, klein)
  if (verzeichnis + 2 > ende) return 1
  const eintraege = daten.getUint16(verzeichnis, klein)

  for (let i = 0; i < eintraege; i += 1) {
    const eintrag = verzeichnis + 2 + i * 12
    if (eintrag + 12 > ende) return 1
    if (daten.getUint16(eintrag, klein) === 0x0112) {
      const wert = daten.getUint16(eintrag + 8, klein)
      return wert >= 1 && wert <= 8 ? wert : 1
    }
  }
  return 1
}

/**
 * Ein Punkt der gespeicherten Pixel (in Anteilen) dorthin, wo er angezeigt
 * wird – nach der EXIF-Ausrichtung.
 */
export function ausgerichtet(punkt: Punkt, ausrichtung: number): Punkt {
  const { x, y } = punkt
  switch (ausrichtung) {
    case 2: // waagrecht gespiegelt
      return { x: 1 - x, y }
    case 3: // auf dem Kopf
      return { x: 1 - x, y: 1 - y }
    case 4: // senkrecht gespiegelt
      return { x, y: 1 - y }
    case 5: // an der Hauptdiagonale gespiegelt
      return { x: y, y: x }
    case 6: // um 90° nach rechts zu drehen
      return { x: 1 - y, y: x }
    case 7: // an der Nebendiagonale gespiegelt
      return { x: 1 - y, y: 1 - x }
    case 8: // um 90° nach links zu drehen
      return { x: y, y: 1 - x }
    default:
      return { x, y }
  }
}

/**
 * Aus den vier Ecken, die der Leser in Pixeln meldet, die Lage auf der
 * angezeigten Seite: das umschliessende Rechteck, in Anteilen, auf vier
 * Stellen gerundet. Ein schräg fotografierter Code wird so zu einem Rechteck,
 * das ihn ganz umfasst – zum Antippen genügt das.
 */
export function lageAusEcken(
  ecken: Punkt[],
  masse: { breite: number; hoehe: number },
  ausrichtung = 1,
): Lage | null {
  if (ecken.length === 0 || masse.breite <= 0 || masse.hoehe <= 0) return null

  const punkte = ecken.map((ecke) =>
    ausgerichtet({ x: ecke.x / masse.breite, y: ecke.y / masse.hoehe }, ausrichtung),
  )
  const xs = punkte.map((punkt) => klemmen(punkt.x))
  const ys = punkte.map((punkt) => klemmen(punkt.y))
  const links = Math.min(...xs)
  const oben = Math.min(...ys)
  const breite = Math.max(...xs) - links
  const hoehe = Math.max(...ys) - oben
  if (!(breite > 0) || !(hoehe > 0)) return null

  return { x: runden(links), y: runden(oben), breite: runden(breite), hoehe: runden(hoehe) }
}

function klemmen(wert: number): number {
  return Number.isFinite(wert) ? Math.min(1, Math.max(0, wert)) : 0
}

function runden(wert: number): number {
  return Math.round(wert * 10_000) / 10_000
}
