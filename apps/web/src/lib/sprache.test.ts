import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'

import { diktiere, fuegeZusammen, type Erkennung } from './sprache.ts'

class Falsch implements Erkennung {
  static alle: Falsch[] = []
  lang = ''
  interimResults = false
  continuous = false
  onstart: Erkennung['onstart'] = null
  onspeechstart: Erkennung['onspeechstart'] = null
  onresult: Erkennung['onresult'] = null
  onerror: Erkennung['onerror'] = null
  onend: Erkennung['onend'] = null
  abgebrochen = false

  constructor() {
    Falsch.alle.push(this)
  }
  start(): void {
    this.onstart?.()
  }
  abort(): void {
    this.abgebrochen = true
  }
  sagt(...saetze: string[]): void {
    this.onresult?.({ results: saetze.map((transcript) => [{ transcript }]) })
  }
}

function beginne(satzweise = false, stilleMs = 1000) {
  const texte: string[] = []
  const enden: string[] = []
  const diktat = diktiere(
    { beiText: (text) => texte.push(text), beiEnde: (meldung) => enden.push(meldung) },
    { Klasse: Falsch, satzweise, stilleMs },
  )
  return { diktat, texte, enden, letzte: () => Falsch.alle.at(-1) as Falsch }
}

beforeEach(() => {
  Falsch.alle = []
})

describe('Diktierte Stücke zusammensetzen', () => {
  it('hängt an und ersetzt, was nochmals von vorne kommt', () => {
    assert.equal(fuegeZusammen(['Milch', ' und Brot ']), 'Milch und Brot')
    assert.equal(fuegeZusammen(['Milch', 'Milch und', 'Milch und Brot']), 'Milch und Brot')
    assert.equal(fuegeZusammen(['Milch', 'Milchreis']), 'Milch Milchreis')
  })
})

describe('Diktieren', () => {
  it('liefert den laufenden Text und hört auf Wunsch auf', () => {
    const { diktat, texte, enden, letzte } = beginne()
    assert.equal(letzte().lang, 'de-CH')
    letzte().sagt('Milch')
    letzte().sagt('Milch', 'und Brot')
    diktat.beende()
    letzte().sagt('zu spät')
    assert.deepEqual(texte, ['Milch', 'Milch und Brot'])
    assert.deepEqual(enden, [''])
    assert.equal(letzte().abgebrochen, true)
  })

  it('hört auf Android nach jedem Satz weiter zu, bis nichts mehr kommt', () => {
    const { diktat, texte, enden, letzte } = beginne(true)
    letzte().sagt('Erster Satz')
    letzte().onend?.()
    letzte().sagt('zweiter')
    letzte().onend?.()
    assert.equal(texte.at(-1), 'Erster Satz zweiter')
    assert.deepEqual(enden, [])
    letzte().onend?.()
    assert.deepEqual(enden, [''])
    diktat.beende()
    assert.equal(enden.length, 1)
  })

  it('weicht auf Deutsch aus, wenn es Schweizerdeutsch nicht gibt', () => {
    const { diktat, letzte } = beginne()
    letzte().onerror?.({ error: 'language-not-supported' })
    letzte().onend?.()
    assert.equal(letzte().lang, 'de-DE')
    diktat.beende()
  })

  it('erklärt, was zu tun ist, wenn das Mikrofon gesperrt ist', () => {
    const { enden, letzte } = beginne()
    letzte().onerror?.({ error: 'not-allowed' })
    letzte().onend?.()
    assert.match(enden[0] ?? '', /nicht freigegeben/)
  })

  it('hört nach langer Stille von selbst auf', async () => {
    const { enden } = beginne(false, 5)
    await new Promise((fertig) => setTimeout(fertig, 20))
    assert.match(enden[0] ?? '', /kein Text/)
  })
})
