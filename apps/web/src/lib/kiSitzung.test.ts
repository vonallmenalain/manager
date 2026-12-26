import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { KiAktion, KiDatei, KiEintrag, KiStand, KiZeile } from '@manager/shared'

import { neuerLauf, sitzungNach, standNach, type KiSitzung } from './kiSitzung.ts'

const verbrauch = { prozent: 3 }

function aktion(id: string, aenderung: Partial<KiAktion> = {}): KiAktion {
  return {
    id,
    nr: 1,
    titel: '4 Einträge auf die Einkaufsliste',
    zeilen: [],
    status: 'offen',
    meldung: null,
    heikel: false,
    rueckgaengig: false,
    pfad: null,
    betrifft: ['shopping'],
    ...aenderung,
  }
}

const eintrag: KiEintrag = {
  id: 'e1',
  frage: 'Milch',
  dateien: [{ nr: 1, name: 'rechnung.pdf' }],
  antwort: 'Ist drauf.',
  nachgesehen: [],
  aktionen: ['a1'],
  fehler: null,
  am: '2026-12-26T10:00:00.000Z',
}

const datei = (nr: number): KiDatei => ({
  id: `d${nr}`,
  nr,
  name: `${nr}.pdf`,
  mimeType: 'application/pdf',
  sizeBytes: 1,
  lesbar: 'pdf',
  documentId: null,
})

const stand: KiStand = {
  aus: null,
  verbrauch: { prozent: 0 },
  laeuft: true,
  verlauf: [],
  aktionen: [],
  dateien: [datei(1), datei(2)],
}

const laufend: KiSitzung = { entwurf: '', fehler: '', auftrag: null, lauf: neuerLauf('Milch', []) }
const nach = (zeilen: KiZeile[], anfang = laufend): KiSitzung => zeilen.reduce(sitzungNach, anfang)

describe('Eine Antwort, während sie entsteht', () => {
  it('setzt den Text zusammen und beginnt nach dem Nachsehen neu', () => {
    const { lauf } = nach([
      { art: 'text', text: 'Ich schaue ', neu: true },
      { art: 'text', text: 'nach.' },
      { art: 'schritt', text: 'Sieht nach: Einkaufsliste' },
      { art: 'puls' },
    ])
    assert.equal(lauf?.text, 'Ich schaue nach.')
    assert.equal(lauf?.schritt, 'Sieht nach: Einkaufsliste')
    const danach = nach([{ art: 'text', text: 'Fünf Dinge.', neu: true }], { ...laufend, lauf })
    assert.equal(danach.lauf?.text, 'Fünf Dinge.')
  })

  it('zeigt jede Karte einmal, auch wenn sie sich ändert', () => {
    const { lauf } = nach([
      { art: 'aktion', aktion: aktion('a1') },
      { art: 'aktion', aktion: aktion('a1', { status: 'erledigt' }) },
    ])
    assert.deepEqual(lauf?.aktionen, ['a1'])
  })

  it('beginnt von vorne, wenn der Server alles nochmals erzählt', () => {
    const { lauf } = nach([
      { art: 'text', text: 'Alt', neu: true },
      { art: 'frage', frage: 'Milch', dateien: [] },
    ])
    assert.equal(lauf?.text, '')
  })

  it('legt die Frage zurück ins Feld, wenn sie nicht ankam', () => {
    const fehler: KiZeile = {
      art: 'fehler',
      fehler: 'Überlastet.',
      grund: 'spaeter',
      aus: null,
      verbrauch,
      eintrag: null,
    }
    assert.deepEqual(nach([fehler]), { entwurf: 'Milch', lauf: null, fehler: 'Überlastet.', auftrag: null })
    // Was inzwischen getippt wurde, geht vor.
    assert.equal(nach([fehler], { ...laufend, entwurf: 'Brot' }).entwurf, 'Brot')
    // Selbst abgebrochen: Das braucht keine Meldung.
    assert.equal(nach([{ ...fehler, grund: 'abgebrochen' }]).fehler, '')
  })

  it('lässt das Feld leer, wenn die Frage schon im Gespräch steht', () => {
    const danach = nach([
      { art: 'fehler', fehler: 'x', grund: 'spaeter', aus: null, verbrauch, eintrag },
    ])
    assert.deepEqual(danach, { entwurf: '', lauf: null, fehler: '', auftrag: null })
  })
})

describe('Das gespeicherte Gespräch', () => {
  it('übernimmt Karten und die fertige Antwort', () => {
    const danach = [
      { art: 'aktion', aktion: aktion('a1') },
      { art: 'aktion', aktion: aktion('a1', { status: 'erledigt' }) },
      { art: 'fertig', eintrag, verbrauch },
    ].reduce((bisher, zeile) => standNach(bisher, zeile as KiZeile), stand)
    assert.equal(danach.laeuft, false)
    assert.deepEqual(danach.verlauf, [eintrag])
    assert.deepEqual(danach.aktionen.map((karte) => karte.status), ['erledigt'])
    // Verschickt ist nur die erste Datei; die zweite kam währenddessen dazu.
    assert.deepEqual(danach.dateien.map((wartend) => wartend.nr), [2])
    assert.deepEqual(standNach(danach, { art: 'fertig', eintrag, verbrauch }).verlauf, [eintrag])
  })

  it('schaltet ab, wenn der Anbieter nicht mehr will', () => {
    const aus = { grund: 'guthaben', text: 'Kein Guthaben.', meldung: null } as const
    const danach = standNach(stand, {
      art: 'fehler',
      fehler: aus.text,
      grund: 'aus',
      aus,
      verbrauch,
      eintrag: null,
    })
    assert.deepEqual(danach.aus, aus)
    assert.equal(danach.dateien.length, 2)
  })
})
