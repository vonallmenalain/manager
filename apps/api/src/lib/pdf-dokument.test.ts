import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import {
  abschnitte,
  angestellteInputSchema,
  arbeitsvertragDokument,
  berechneMonat,
  lohnabrechnungDokument,
  personKopf,
  saetzeFuerJahr,
  type Angestellte,
  type Arbeitgeber,
  type Dokument,
  type Einsatz,
} from '@manager/shared'

import { dokumentAlsPdf } from './pdf-dokument.ts'

const ARBEITGEBER: Arbeitgeber = {
  name: 'Beispiel Arbeitgeberin',
  strasse: 'Beispielstrasse 2',
  plzOrt: '3000 Bern',
  telefon: '',
  email: '',
  abrechnungsnummer: '',
}

function person(): Angestellte {
  return {
    ...angestellteInputSchema.parse({
      // Ein Buchstabe ausserhalb von WinAnsi: Er darf das PDF nicht verhindern.
      vorname: 'Olha',
      nachname: 'Muster-Ковальчук',
      ahvNummer: '7569217076985',
      iban: 'CH9300762011623852957',
      eintritt: '2027-01-04',
      ausweis: 'S',
      lohnsaetze: [{ gueltigAb: '2027-01-01', betragCents: 3000 }],
    }),
    id: 'p1',
    vertragDocumentId: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  }
}

const EINSAETZE: Einsatz[] = ['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26'].map(
  (datum, i) => ({
    id: `e${i}`,
    angestellteId: 'p1',
    datum,
    minuten: 240,
    art: 'arbeit',
    spesenCents: 0,
    notiz: '',
    createdAt: `2027-01-0${i + 1}T00:00:00.000Z`,
  }),
)

const DATUM = new Date('2027-01-29T12:00:00Z')

function lohnabrechnung(): Dokument {
  const abrechnung = berechneMonat({
    person: person(),
    einsaetze: EINSAETZE,
    year: 2027,
    month: 1,
    saetze: saetzeFuerJahr(2027, []),
  })
  assert.ok(abrechnung)
  return lohnabrechnungDokument({
    abrechnung,
    arbeitgeber: ARBEITGEBER,
    person: personKopf(person()),
    datum: '2027-01-29',
  })
}

/** Liest den Text mit pdftotext, sofern vorhanden – im Container ist es das. */
function pdfText(bytes: Uint8Array): string | null {
  const ordner = mkdtempSync(join(tmpdir(), 'pdf-dokument-'))
  try {
    const datei = join(ordner, 'd.pdf')
    writeFileSync(datei, bytes)
    return execFileSync('pdftotext', ['-layout', datei, '-'], { encoding: 'utf8' })
  } catch {
    return null
  } finally {
    rmSync(ordner, { recursive: true, force: true })
  }
}

describe('dokumentAlsPdf', () => {
  it('setzt eine Lohnabrechnung als PDF', async () => {
    const bytes = await dokumentAlsPdf(lohnabrechnung(), DATUM)
    assert.equal(Buffer.from(bytes.slice(0, 5)).toString('latin1'), '%PDF-')
    assert.ok(bytes.length > 1000 && bytes.length < 60_000, `${bytes.length} Bytes`)

    const text = pdfText(bytes)
    if (text === null) return // ohne pdftotext genügt, dass ein PDF entsteht
    assert.match(text, /Lohnabrechnung Januar 2027/)
    assert.match(text, /Bruttolohn\s+520\.00/)
    assert.match(text, /Auszahlung \(Nettolohn\)\s+460\.75/)
    assert.match(text, /756\.9217\.0769\.85/)
    // Kyrillisch gibt es in Helvetica nicht – ersetzt, nicht abgestürzt.
    assert.match(text, /Muster-\?+/)
    // Eine Seite braucht keine Seitenzahl.
    assert.doesNotMatch(text, /Seite \d+ von/)
  })

  it('ergibt aus demselben Dokument dieselbe Datei', async () => {
    const a = await dokumentAlsPdf(lohnabrechnung(), DATUM)
    const b = await dokumentAlsPdf(lohnabrechnung(), DATUM)
    assert.deepEqual(Buffer.from(a), Buffer.from(b))
  })

  it('bricht einen langen Vertrag auf mehrere Seiten um', async () => {
    const vertrag = arbeitsvertragDokument({
      arbeitgeber: ARBEITGEBER,
      person: person(),
      saetze: saetzeFuerJahr(2027, []),
      datum: '2026-12-14',
    })
    const bytes = await dokumentAlsPdf(vertrag, DATUM)
    const text = pdfText(bytes)
    if (text === null) return
    assert.match(text, /Seite 1 von [2-9]/)
    assert.match(text, /Krankentaggeldversicherung/)
    assert.match(text, /Arbeitnehmerin: Olha Muster-/)

    // Umgebrochen wird zwischen zwei Abschnitten: Jede weitere Seite beginnt
    // mit einer Überschrift, und die Unterschriften stehen nicht allein.
    const seiten = text.split('\f').filter((seite) => seite.trim())
    assert.ok(seiten.length >= 2)
    for (const seite of seiten.slice(1)) {
      const ersteZeile = seite.split('\n').find((zeile) => zeile.trim()) ?? ''
      assert.match(ersteZeile.trim(), /^\d+\. \S/, `Seite beginnt mitten im Abschnitt: ${ersteZeile}`)
    }
    const letzte = seiten.at(-1) ?? ''
    assert.match(letzte, /Arbeitnehmerin: Olha Muster-/)
    assert.match(letzte, /\d+\. Schlussbestimmungen/)
  })
})

describe('abschnitte', () => {
  it('fasst eine Überschrift mit ihrem Text zusammen, die Unterschriften mit dem letzten', () => {
    const gruppen = abschnitte([
      { typ: 'titel', text: 'Vertrag' },
      { typ: 'absatz', text: 'zwischen' },
      { typ: 'ueberschrift', text: '1. Beginn' },
      { typ: 'absatz', text: 'a' },
      { typ: 'absatz', text: 'b' },
      { typ: 'ueberschrift', text: '2. Schluss' },
      { typ: 'absatz', text: 'c' },
      { typ: 'unterschriften', ortDatum: 'Bern, den', felder: ['A', 'B'] },
    ])
    assert.deepEqual(
      gruppen.map((gruppe) => gruppe.map((block) => block.typ)),
      [['titel'], ['absatz'], ['ueberschrift', 'absatz', 'absatz'], ['ueberschrift', 'absatz', 'unterschriften']],
    )
  })
})
