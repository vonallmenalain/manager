import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { liesText, liesZeile } from './kiText.ts'

describe('Auszeichnungen in einer Zeile', () => {
  it('erkennt fett, kursiv und Code', () => {
    assert.deepEqual(liesZeile('Das sind **CHF 20.00** für *Milch* und `V3`.'), [
      { text: 'Das sind ' },
      { text: 'CHF 20.00', art: 'fett' },
      { text: ' für ' },
      { text: 'Milch', art: 'kursiv' },
      { text: ' und ' },
      { text: 'V3', art: 'code' },
      { text: '.' },
    ])
  })

  it('lässt Rechenzeichen und angefangene Auszeichnungen stehen', () => {
    assert.deepEqual(liesZeile('3 * 4 * 5'), [{ text: '3 * 4 * 5' }])
    assert.deepEqual(liesZeile('Es sind **noch'), [{ text: 'Es sind **noch' }])
  })

  it('behält von Links und Bildern nur den Text', () => {
    assert.deepEqual(liesZeile('Siehe [hier](https://example.com) ![Bild](x.png)'), [
      { text: 'Siehe hier Bild' },
    ])
  })

  it('macht aus HTML keine Elemente, sondern Text', () => {
    assert.deepEqual(liesZeile('<img src=x onerror=alert(1)>'), [
      { text: '<img src=x onerror=alert(1)>' },
    ])
  })
})

describe('Bausteine einer Antwort', () => {
  it('trennt Absätze, Titel und Listen', () => {
    const bloecke = liesText('Kurz:\nzwei Zeilen\n\n## Offen\n- Milch\n  - fettarm\n- Brot\nDanach.')
    assert.deepEqual(
      bloecke.map((block) => block.art),
      ['absatz', 'titel', 'liste', 'absatz'],
    )
    const liste = bloecke[2]
    assert.ok(liste?.art === 'liste')
    assert.equal(liste.nummeriert, false)
    assert.deepEqual(liste.punkte, [
      { text: [{ text: 'Milch' }], unter: [[{ text: 'fettarm' }]] },
      { text: [{ text: 'Brot' }], unter: [] },
    ])
  })

  it('zählt eine nummerierte Liste dort weiter, wo sie beginnt', () => {
    const [liste] = liesText('3. drei\n4. vier')
    assert.ok(liste?.art === 'liste' && liste.nummeriert)
    assert.equal(liste.beginn, 3)
  })

  it('stellt Beträge in Tabellen rechts, Jahre links', () => {
    const [tabelle] = liesText(
      '| Jahr | Betrag | Was |\n|---|---:|---|\n| 2025 | CHF 1\'234.50 | Strom |\n| 2026 | **20.00** |  |',
    )
    assert.ok(tabelle?.art === 'tabelle')
    assert.deepEqual(tabelle.rechts, [false, true, false])
    assert.equal(tabelle.zeilen.length, 2)
    assert.deepEqual(tabelle.zeilen[1]?.[2], [])
  })

  it('kommt mit einer halben Tabelle zurecht, solange die KI noch schreibt', () => {
    assert.equal(liesText('| Jahr | Bet')[0]?.art, 'absatz')
    assert.equal(liesText('| Jahr | Betrag |\n|---|---|')[0]?.art, 'tabelle')
  })
})
