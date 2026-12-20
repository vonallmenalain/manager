import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { dokumentAusPfad, dokumentLink } from './dokumentLink.ts'

const ID = '3f2b9c1e-5a7d-4e8f-9b0a-1c2d3e4f5a6b'

describe('Link auf ein Dokument', () => {
  it('zeigt auf die Detailseite im Manager', () => {
    assert.equal(
      dokumentLink('https://manager.alae.app', ID),
      `https://manager.alae.app/app/dokumente/${ID}`,
    )
  })

  it('verträgt einen Schrägstrich am Ende der Adresse', () => {
    assert.equal(
      dokumentLink('https://manager.alae.app/', ID),
      `https://manager.alae.app/app/dokumente/${ID}`,
    )
  })

  it('kodiert eine Kennung mit Sonderzeichen', () => {
    assert.equal(dokumentLink('http://localhost:5173', 'a/b c'), 'http://localhost:5173/app/dokumente/a%2Fb%20c')
  })

  it('findet aus dem eigenen Link wieder die Kennung', () => {
    const { pathname } = new URL(dokumentLink('https://manager.alae.app', ID))
    assert.equal(dokumentAusPfad(pathname), ID)
    assert.equal(dokumentAusPfad(new URL(dokumentLink('http://x', 'a/b c')).pathname), 'a/b c')
  })
})

describe('Pfad eines geteilten Dokuments erkennen', () => {
  it('erkennt die Detailseite, auch mit Schrägstrich am Ende', () => {
    assert.equal(dokumentAusPfad(`/app/dokumente/${ID}`), ID)
    assert.equal(dokumentAusPfad(`/app/dokumente/${ID}/`), ID)
  })

  it('übergeht alles andere', () => {
    assert.equal(dokumentAusPfad('/app/'), null)
    assert.equal(dokumentAusPfad('/app/dokumente'), null)
    assert.equal(dokumentAusPfad('/app/dokumente/'), null)
    assert.equal(dokumentAusPfad(`/app/dokumente/${ID}/datei`), null)
    assert.equal(dokumentAusPfad('/app/notizen'), null)
    // Die DocBase hat keine geteilten Manager-Dokumente.
    assert.equal(dokumentAusPfad(`/docbase/dokumente/${ID}`), null)
    assert.equal(dokumentAusPfad(`/application/dokumente/${ID}`), null)
  })

  it('nimmt eine kaputte Kodierung nicht für eine Kennung', () => {
    assert.equal(dokumentAusPfad('/app/dokumente/%E0%A4%A'), null)
  })
})
