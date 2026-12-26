import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { entschluesseln, verschluesseln } from './schluessel.ts'

const GEHEIMNIS = 'ein-sitzungsgeheimnis-mit-genug-zeichen'

describe('verschluesseln', () => {
  it('gibt zurück, was hineinging, und sieht jedes Mal anders aus', () => {
    const eins = verschluesseln('sk-ant-geheim', GEHEIMNIS)
    const zwei = verschluesseln('sk-ant-geheim', GEHEIMNIS)
    assert.notEqual(eins, zwei)
    assert.ok(!eins.includes('geheim'))
    assert.equal(entschluesseln(eins, GEHEIMNIS), 'sk-ant-geheim')
    assert.equal(entschluesseln(zwei, GEHEIMNIS), 'sk-ant-geheim')
  })

  it('liefert nichts mit einem anderen Geheimnis oder nach einer Änderung', () => {
    const eintrag = verschluesseln('sk-ant-geheim', GEHEIMNIS)
    assert.equal(entschluesseln(eintrag, `${GEHEIMNIS}!`), null)
    assert.equal(entschluesseln(`${eintrag.slice(0, -4)}AAAA`, GEHEIMNIS), null)
    assert.equal(entschluesseln('Unsinn', GEHEIMNIS), null)
  })
})
