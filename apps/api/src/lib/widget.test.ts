import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  bearerSchluessel,
  einkaufNachAbteilung,
  geraeteName,
  hashSchluessel,
  KOPPLUNG_GUELTIG_MS,
  kopplungen,
  neuerSchluessel,
  notizVorschau,
  OHNE_ABTEILUNG,
} from './widget.ts'

describe('bearerSchluessel', () => {
  it('liest den Schlüssel aus dem Kopf', () => {
    const schluessel = neuerSchluessel()
    assert.equal(bearerSchluessel(`Bearer ${schluessel}`), schluessel)
  })

  it('nimmt nichts anderes an', () => {
    assert.equal(bearerSchluessel(undefined), null)
    assert.equal(bearerSchluessel(''), null)
    assert.equal(bearerSchluessel('Basic abc'), null)
    assert.equal(bearerSchluessel('Bearer kurz'), null)
    assert.equal(bearerSchluessel('Bearer abc def ghi jkl mno pqr stu'), null)
  })
})

describe('neuerSchluessel', () => {
  it('ist jedes Mal ein anderer und passt in eine Adresse', () => {
    const a = neuerSchluessel()
    const b = neuerSchluessel()
    assert.notEqual(a, b)
    assert.match(a, /^[A-Za-z0-9_-]{43}$/)
  })

  it('wird nur als Hash abgelegt', () => {
    const schluessel = neuerSchluessel()
    assert.match(hashSchluessel(schluessel), /^[0-9a-f]{64}$/)
    assert.notEqual(hashSchluessel(schluessel), schluessel)
  })
})

describe('kopplungen', () => {
  it('löst einen Code genau einmal ein', () => {
    const k = kopplungen()
    const { code } = k.ausstellen('user-1')
    assert.equal(k.einloesen(code), 'user-1')
    assert.equal(k.einloesen(code), null)
  })

  it('kennt keine erfundenen Codes', () => {
    const k = kopplungen()
    k.ausstellen('user-1')
    assert.equal(k.einloesen(neuerSchluessel()), null)
  })

  it('lässt einen Code nach zehn Minuten verfallen', () => {
    let jetzt = 1_000_000
    const k = kopplungen(() => jetzt)
    const { code, gueltigBis } = k.ausstellen('user-1')
    assert.equal(gueltigBis, new Date(1_000_000 + KOPPLUNG_GUELTIG_MS).toISOString())
    jetzt += KOPPLUNG_GUELTIG_MS
    assert.equal(k.einloesen(code), null)
  })

  it('räumt Abgelaufenes weg und behält nicht beliebig viele', () => {
    let jetzt = 0
    const k = kopplungen(() => jetzt)
    for (let i = 0; i < 500; i++) k.ausstellen(`user-${i}`)
    assert.ok(k.anzahl <= 200)
    jetzt += KOPPLUNG_GUELTIG_MS + 1
    assert.equal(k.anzahl, 0)
  })
})

describe('notizVorschau', () => {
  it('zeigt bei einer Liste zuerst das Offene, mit Kästchen', () => {
    assert.equal(
      notizVorschau('liste', '[x] Brot\n[ ] Milch\n[ ] Eier'),
      '☐ Milch\n☐ Eier\n☑ Brot',
    )
  })

  it('lässt Text, wie er ist – nur ohne Wüste aus Leerzeilen', () => {
    assert.equal(notizVorschau('text', '  Einkauf\n\n\n\nMorgen  '), 'Einkauf\n\nMorgen')
  })

  it('kürzt langen Text an einer Wortgrenze', () => {
    const text = 'Wort '.repeat(200)
    const kurz = notizVorschau('text', text, 50)
    assert.ok(kurz.length <= 52, kurz)
    assert.ok(kurz.endsWith('Wort …'), kurz)
  })
})

describe('einkaufNachAbteilung', () => {
  const abteilungen = [
    { id: 'gemuese', name: 'Gemüse', sortOrder: 10 },
    { id: 'molkerei', name: 'Molkerei', sortOrder: 20 },
    { id: 'leer', name: 'Leer', sortOrder: 30 },
  ]

  it('ordnet nach dem Rundgang und lässt Erledigtes und leere Abteilungen weg', () => {
    const gruppen = einkaufNachAbteilung(
      [
        { id: '1', text: 'Milch', sectionId: 'molkerei', done: false },
        { id: '2', text: 'Rüebli', sectionId: 'gemuese', done: false },
        { id: '3', text: 'Butter', sectionId: 'molkerei', done: true },
        { id: '4', text: 'Joghurt', sectionId: 'molkerei', done: false },
      ],
      abteilungen,
    )
    assert.deepEqual(gruppen, [
      { name: 'Gemüse', eintraege: [{ id: '2', text: 'Rüebli' }] },
      {
        name: 'Molkerei',
        eintraege: [
          { id: '1', text: 'Milch' },
          { id: '4', text: 'Joghurt' },
        ],
      },
    ])
  })

  it('sammelt Unbekanntes am Ende, statt es zu verlieren', () => {
    const gruppen = einkaufNachAbteilung(
      [{ id: '1', text: 'Kerzen', sectionId: 'gibt-es-nicht', done: false }],
      abteilungen,
    )
    assert.deepEqual(gruppen, [{ name: OHNE_ABTEILUNG, eintraege: [{ id: '1', text: 'Kerzen' }] }])
  })
})

describe('geraeteName', () => {
  it('kürzt und entfernt Steuerzeichen', () => {
    assert.equal(geraeteName('Google\u0000 Pixel\n8'), 'Google Pixel 8')
    assert.equal(geraeteName('x'.repeat(200)).length, 80)
    assert.equal(geraeteName(42), '')
  })
})
