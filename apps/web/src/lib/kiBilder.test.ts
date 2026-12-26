import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { passeEin, schneide } from './kiBilder.ts'

const felder = (breite: number, hoehe: number): number =>
  Math.ceil(breite / 28) * Math.ceil(hoehe / 28)

describe('Bilder für die KI verkleinern', () => {
  it('lässt kleine Bilder, wie sie sind', () => {
    assert.deepEqual(passeEin({ breite: 1080, hoehe: 1920 }), { breite: 1080, hoehe: 1920 })
  })

  it('verkleinert ein Handyfoto im selben Seitenverhältnis', () => {
    const { breite, hoehe } = passeEin({ breite: 3024, hoehe: 4032 })
    assert.ok(felder(breite, hoehe) <= 4784)
    assert.ok(hoehe <= 2576)
    assert.ok(Math.abs(breite / hoehe - 0.75) < 0.01)
    // Und nicht kleiner als nötig.
    assert.ok(felder(breite, hoehe) > 4500)
  })
})

describe('Lange Screenshots zerschneiden', () => {
  it('lässt ein gewöhnliches Bild ganz', () => {
    assert.equal(schneide({ breite: 1080, hoehe: 2400 })?.length, 1)
  })

  it('deckt die ganze Länge ab, mit Überlappung', () => {
    const hoehe = 9000
    const stuecke = schneide({ breite: 1080, hoehe })
    assert.ok(stuecke && stuecke.length > 1)
    assert.equal(stuecke[0]?.oben, 0)
    const letztes = stuecke.at(-1)
    assert.equal((letztes?.oben ?? 0) + (letztes?.hoehe ?? 0), hoehe)
    for (const [nr, stueck] of stuecke.slice(1).entries()) {
      const davor = stuecke[nr]
      assert.ok(davor && stueck.oben < davor.oben + davor.hoehe)
    }
  })

  it('gibt bei übermässig langen auf', () => {
    assert.equal(schneide({ breite: 1080, hoehe: 40_000 }), null)
  })
})
