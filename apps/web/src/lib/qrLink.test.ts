import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { linkAnzeige, ohneDoppelte, qrLink, qrLinks } from './qrLink.ts'

describe('Link aus einem QR-Code', () => {
  it('nimmt eine Webadresse, wie sie ist', () => {
    assert.equal(qrLink('https://www.example.ch/umfrage?code=4711'), 'https://www.example.ch/umfrage?code=4711')
    assert.equal(qrLink('  http://example.ch/a  '), 'http://example.ch/a')
  })

  it('ergänzt https bei einer Adresse, die mit www. beginnt', () => {
    assert.equal(qrLink('www.example.ch/umfrage'), 'https://www.example.ch/umfrage')
    assert.equal(qrLink('www.example.ch'), 'https://www.example.ch/')
  })

  it('versteht die Schreibweise mit URL: davor', () => {
    assert.equal(qrLink('URL:https://example.ch/x'), 'https://example.ch/x')
    assert.equal(qrLink('URLTO:https://example.ch/y'), 'https://example.ch/y')
  })

  it('macht aus allem anderen keinen Link', () => {
    // Die Zahlungsangaben einer Schweizer QR-Rechnung.
    assert.equal(qrLink('SPC\n0200\n1\nCH5800000000000000000\nS\nMuster AG'), null)
    assert.equal(qrLink('WIFI:S:Heim;T:WPA;P:geheim;;'), null)
    assert.equal(qrLink('javascript:alert(1)'), null)
    assert.equal(qrLink('intent://scan/#Intent;scheme=zxing;end'), null)
    assert.equal(qrLink('tel:+41311234567'), null)
    assert.equal(qrLink('mailto:info@example.ch'), null)
    assert.equal(qrLink('Einfach ein Satz.'), null)
    assert.equal(qrLink('https://intranet'), null)
    assert.equal(qrLink(''), null)
  })
})

describe('Anzeige eines Links', () => {
  it('zeigt Adresse und Pfad, ohne Schema und www.', () => {
    assert.equal(linkAnzeige('https://www.example.ch/umfrage?login=1'), 'example.ch/umfrage?login=1')
    assert.equal(linkAnzeige('https://example.ch/'), 'example.ch')
  })

  it('lässt Unlesbares stehen, wie es ist', () => {
    assert.equal(linkAnzeige('kein link'), 'kein link')
  })
})

describe('Links eines Dokuments', () => {
  const lage = { x: 0.6, y: 0.5, breite: 0.1, hoehe: 0.07 }

  it('nimmt nur die Codes, die zu einer Webseite führen, nach Seiten geordnet', () => {
    const links = qrLinks([
      { seite: 2, text: 'https://example.ch/b', lage },
      { seite: 1, text: 'SPC\n0200\n1', lage: null },
      { seite: 1, text: 'www.example.ch/a', lage: null },
    ])
    assert.deepEqual(links, [
      { seite: 1, link: 'https://www.example.ch/a', lage: null },
      { seite: 2, link: 'https://example.ch/b', lage },
    ])
  })

  it('kennt ohne Suche keine Links', () => {
    assert.deepEqual(qrLinks(null), [])
    assert.deepEqual(qrLinks(undefined), [])
  })

  it('führt denselben Link in der Liste nur einmal', () => {
    const links = qrLinks([
      { seite: 1, text: 'https://example.ch/a', lage },
      { seite: 2, text: 'https://example.ch/a', lage },
      { seite: 2, text: 'https://example.ch/b', lage },
    ])
    assert.deepEqual(
      ohneDoppelte(links).map((eintrag) => [eintrag.seite, eintrag.link]),
      [
        [1, 'https://example.ch/a'],
        [2, 'https://example.ch/b'],
      ],
    )
  })
})
