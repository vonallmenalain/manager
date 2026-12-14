import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { darfNeuLaden, RUHE_MS, type Lage } from './appUpdateRuhe.ts'

const RUHIG: Lage = {
  sichtbar: true,
  fensterOffen: false,
  vollbildOffen: false,
  eingabeInArbeit: false,
  speichert: false,
  seitLetzterEingabeMs: RUHE_MS,
}

describe('darfNeuLaden', () => {
  it('lädt neu, sobald eine Weile nichts passiert ist', () => {
    assert.equal(darfNeuLaden(RUHIG), true)
    assert.equal(darfNeuLaden({ ...RUHIG, seitLetzterEingabeMs: RUHE_MS - 1 }), false)
  })

  it('wartet, solange ein Fenster, der Scanner oder ein angefangener Text offen ist', () => {
    assert.equal(darfNeuLaden({ ...RUHIG, fensterOffen: true }), false)
    assert.equal(darfNeuLaden({ ...RUHIG, vollbildOffen: true }), false)
    assert.equal(darfNeuLaden({ ...RUHIG, eingabeInArbeit: true }), false)
  })

  it('wartet, solange gespeichert wird – auch im Hintergrund', () => {
    assert.equal(darfNeuLaden({ ...RUHIG, speichert: true }), false)
    assert.equal(darfNeuLaden({ ...RUHIG, sichtbar: false, speichert: true }), false)
  })

  it('lädt im Hintergrund sofort, ohne die Ruhezeit abzuwarten', () => {
    assert.equal(darfNeuLaden({ ...RUHIG, sichtbar: false, seitLetzterEingabeMs: 0 }), true)
    assert.equal(darfNeuLaden({ ...RUHIG, sichtbar: false, fensterOffen: true }), false)
  })
})
