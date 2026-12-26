import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { kostenVon, MODELL, monatInZuerich, prozentVon } from './kosten.ts'

describe('kostenVon', () => {
  it('rechnet jede Art Tokens zu ihrem Preis', () => {
    assert.equal(kostenVon({ input_tokens: 1_000_000 }), 4_000_000)
    assert.equal(kostenVon({ output_tokens: 1000 }), 20_000)
    assert.equal(kostenVon({ cache_creation_input_tokens: 1000, cache_read_input_tokens: 1000 }), 5200)
  })

  it('zählt jeden Versuch, den eines Ersatzmodells teurer', () => {
    const iterations = [
      { model: MODELL, input_tokens: 1000 },
      { model: 'ein-anderes', input_tokens: 1000 },
    ]
    assert.equal(kostenVon({ input_tokens: 1000, iterations }), 9000)
  })
})

describe('Monatslimit', () => {
  it('wechselt den Monat nach Schweizer Zeit', () => {
    assert.equal(monatInZuerich(new Date('2026-12-31T22:59:00Z')), '2026-12')
    assert.equal(monatInZuerich(new Date('2026-12-31T23:00:00Z')), '2027-01')
  })

  it('zeigt erst 0 Prozent, wenn wirklich nichts verbraucht ist', () => {
    assert.equal(prozentVon(0, 100), 0)
    assert.equal(prozentVon(1, 100), 0.1)
    assert.equal(prozentVon(12_340_000, 100), 12.4)
    assert.equal(prozentVon(200_000_000, 100), 100)
    assert.equal(prozentVon(0, 0), 100)
  })
})
