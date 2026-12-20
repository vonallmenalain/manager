import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { ausgerichtet, bildMasse, exifAusrichtung, lageAusEcken } from './qr.ts'

/** Ein PNG-Kopf mit Signatur und IHDR – mehr braucht `bildMasse` nicht. */
function pngKopf(breite: number, hoehe: number): Uint8Array {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const daten = new DataView(bytes.buffer)
  daten.setUint32(16, breite)
  daten.setUint32(20, hoehe)
  return bytes
}

/**
 * Der Anfang eines JPEG: SOI, auf Wunsch ein APP1 mit EXIF-Ausrichtung, dann
 * der Abschnitt mit den Massen (SOF0). Bilddaten braucht keine der Prüfungen.
 */
function jpegKopf(breite: number, hoehe: number, ausrichtung?: number, littleEndian = false): Uint8Array {
  const teile: number[] = [0xff, 0xd8]

  if (ausrichtung !== undefined) {
    // TIFF: Kopf (8) + Anzahl (2) + ein Eintrag (12) + nächstes Verzeichnis (4)
    const tiff = new Uint8Array(26)
    const t = new DataView(tiff.buffer)
    t.setUint16(0, littleEndian ? 0x4949 : 0x4d4d)
    t.setUint16(2, 42, littleEndian)
    t.setUint32(4, 8, littleEndian)
    t.setUint16(8, 1, littleEndian)
    t.setUint16(10, 0x0112, littleEndian) // Orientation
    t.setUint16(12, 3, littleEndian) // SHORT
    t.setUint32(14, 1, littleEndian)
    t.setUint16(18, ausrichtung, littleEndian)
    const laenge = 2 + 6 + tiff.length
    teile.push(0xff, 0xe1, laenge >> 8, laenge & 0xff, 0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff)
  }

  // Ein unbeteiligter Abschnitt davor, wie DQT in echten Dateien.
  teile.push(0xff, 0xdb, 0, 4, 0, 0)
  teile.push(0xff, 0xc0, 0, 11, 8, hoehe >> 8, hoehe & 0xff, breite >> 8, breite & 0xff, 1, 1, 0x11, 0)
  return new Uint8Array(teile)
}

describe('Masse eines Bildes', () => {
  it('liest PNG', () => {
    assert.deepEqual(bildMasse(pngKopf(1654, 2339)), { breite: 1654, hoehe: 2339 })
  })

  it('liest JPEG, auch hinter EXIF und anderen Abschnitten', () => {
    assert.deepEqual(bildMasse(jpegKopf(4032, 3024)), { breite: 4032, hoehe: 3024 })
    assert.deepEqual(bildMasse(jpegKopf(4032, 3024, 6)), { breite: 4032, hoehe: 3024 })
  })

  it('liest GIF und BMP', () => {
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00])
    assert.deepEqual(bildMasse(gif), { breite: 320, hoehe: 240 })

    const bmp = new Uint8Array(26)
    const b = new DataView(bmp.buffer)
    b.setUint16(0, 0x424d)
    b.setInt32(18, 800, true)
    b.setInt32(22, -600, true) // von oben nach unten gespeichert
    assert.deepEqual(bildMasse(bmp), { breite: 800, hoehe: 600 })
  })

  it('gibt bei Unbekanntem oder Kaputtem auf, statt zu raten', () => {
    assert.equal(bildMasse(new Uint8Array([1, 2, 3, 4, 5])), null)
    assert.equal(bildMasse(new Uint8Array(0)), null)
    assert.equal(bildMasse(pngKopf(0, 100)), null)
    // Ein JPEG, dessen Abschnitte ins Leere führen.
    assert.equal(bildMasse(new Uint8Array([0xff, 0xd8, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0])), null)
  })
})

describe('EXIF-Ausrichtung', () => {
  it('liest sie in beiden Byte-Reihenfolgen', () => {
    assert.equal(exifAusrichtung(jpegKopf(10, 10, 6)), 6)
    assert.equal(exifAusrichtung(jpegKopf(10, 10, 8, true)), 8)
    assert.equal(exifAusrichtung(jpegKopf(10, 10, 3)), 3)
  })

  it('nimmt „steht richtig" an, wo nichts steht', () => {
    assert.equal(exifAusrichtung(jpegKopf(10, 10)), 1)
    assert.equal(exifAusrichtung(pngKopf(10, 10)), 1)
    assert.equal(exifAusrichtung(jpegKopf(10, 10, 42)), 1)
  })
})

describe('Ausrichten eines Punktes', () => {
  const obenLinks = { x: 0, y: 0 }
  const obenRechts = { x: 1, y: 0 }

  it('dreht bei 6 um 90° nach rechts', () => {
    // Was in der Datei oben links liegt, steht danach oben rechts.
    assert.deepEqual(ausgerichtet(obenLinks, 6), { x: 1, y: 0 })
    assert.deepEqual(ausgerichtet(obenRechts, 6), { x: 1, y: 1 })
  })

  it('dreht bei 8 um 90° nach links und bei 3 auf den Kopf', () => {
    assert.deepEqual(ausgerichtet(obenLinks, 8), { x: 0, y: 1 })
    assert.deepEqual(ausgerichtet(obenLinks, 3), { x: 1, y: 1 })
  })

  it('spiegelt bei 2, 4, 5 und 7', () => {
    assert.deepEqual(ausgerichtet(obenLinks, 2), { x: 1, y: 0 })
    assert.deepEqual(ausgerichtet(obenLinks, 4), { x: 0, y: 1 })
    assert.deepEqual(ausgerichtet(obenRechts, 5), { x: 0, y: 1 })
    assert.deepEqual(ausgerichtet(obenLinks, 7), { x: 1, y: 1 })
  })

  it('lässt bei 1 alles, wie es ist', () => {
    assert.deepEqual(ausgerichtet({ x: 0.3, y: 0.7 }, 1), { x: 0.3, y: 0.7 })
  })
})

describe('Lage aus den vier Ecken', () => {
  const masse = { breite: 1000, hoehe: 2000 }
  const quadrat = [
    { x: 600, y: 1000 },
    { x: 700, y: 1000 },
    { x: 700, y: 1100 },
    { x: 600, y: 1100 },
  ]

  it('rechnet in Anteile der Seite um', () => {
    assert.deepEqual(lageAusEcken(quadrat, masse), { x: 0.6, y: 0.5, breite: 0.1, hoehe: 0.05 })
  })

  it('nimmt bei einem schrägen Code das umschliessende Rechteck', () => {
    const schraeg = [
      { x: 650, y: 1000 },
      { x: 700, y: 1050 },
      { x: 650, y: 1100 },
      { x: 600, y: 1050 },
    ]
    assert.deepEqual(lageAusEcken(schraeg, masse), { x: 0.6, y: 0.5, breite: 0.1, hoehe: 0.05 })
  })

  it('richtet sich nach der Anzeige, nicht nach der Datei', () => {
    // Querformat gespeichert, hochkant angezeigt (EXIF 6): Der Code oben
    // links in der Datei steht auf dem Bildschirm oben rechts.
    const quer = { breite: 2000, hoehe: 1000 }
    const ecken = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 100 },
      { x: 0, y: 100 },
    ]
    assert.deepEqual(lageAusEcken(ecken, quer, 6), { x: 0.9, y: 0, breite: 0.1, hoehe: 0.1 })
  })

  it('bleibt auf der Seite und gibt bei nichts Brauchbarem auf', () => {
    const ueberDenRand = [
      { x: -10, y: -10 },
      { x: 1100, y: -10 },
      { x: 1100, y: 100 },
      { x: -10, y: 100 },
    ]
    assert.deepEqual(lageAusEcken(ueberDenRand, masse), { x: 0, y: 0, breite: 1, hoehe: 0.05 })
    assert.equal(lageAusEcken([], masse), null)
    assert.equal(lageAusEcken([{ x: 5, y: 5 }], masse), null)
    assert.equal(lageAusEcken(quadrat, { breite: 0, hoehe: 0 }), null)
  })
})
