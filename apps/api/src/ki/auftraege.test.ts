import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

// Löst die Importe des Servers auf (`.js` → `.ts`), eine App braucht es hier nicht.
import '../testhilfe/app.ts'

const { AUFTRAEGE_MAX, AUFTRAG_GUELTIG_MS, auftraege } = await import('./auftraege.ts')

const auftrag = (frage: string) => ({ frage, direkt: null })

describe('auftraege', () => {
  it('lässt einen Auftrag nach zehn Minuten verfallen', () => {
    let jetzt = 0
    const a = auftraege(() => jetzt)
    const id = a.hinterlege('anna', auftrag('Milch'))
    const spaet = a.hinterlege('anna', auftrag('Brot'))
    jetzt = AUFTRAG_GUELTIG_MS - 1
    assert.deepEqual(a.hole(id, 'anna'), auftrag('Milch'))
    jetzt = AUFTRAG_GUELTIG_MS
    assert.equal(a.hole(spaet, 'anna'), null)
  })

  it('verbraucht ihn nicht, wenn jemand anderes danach fragt', () => {
    const a = auftraege()
    const id = a.hinterlege('anna', auftrag('Milch'))
    assert.equal(a.hole(id, 'beat'), null)
    assert.deepEqual(a.hole(id, 'anna'), auftrag('Milch'))
  })

  it('behält je Person nur die neusten', () => {
    const a = auftraege()
    const beat = a.hinterlege('beat', auftrag('Käse'))
    const ids = Array.from({ length: AUFTRAEGE_MAX + 2 }, (_, nr) => a.hinterlege('anna', auftrag(`${nr}`)))
    assert.deepEqual(
      ids.map((id) => a.hole(id, 'anna')?.frage),
      [undefined, undefined, '2', '3', '4', '5', '6'],
    )
    assert.deepEqual(a.hole(beat, 'beat'), auftrag('Käse'))
  })
})
