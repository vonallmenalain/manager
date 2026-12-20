import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

import { PDFDocument, StandardFonts } from 'pdf-lib'
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer'

import { qrAusBild, qrCodesLesen } from './qr.ts'

const LINK = 'https://www.example.ch/umfrage?code=4711'

/** Ob poppler da ist – auf dem NAS immer, auf einem Entwicklerrechner nicht zwingend. */
function hatPdftoppm(): boolean {
  try {
    execFileSync('pdftoppm', ['-v'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

async function qrBild(text: string, scale: number): Promise<Uint8Array> {
  const pfad = createRequire(import.meta.url).resolve('zxing-wasm/writer/zxing_writer.wasm')
  const datei = await readFile(pfad)
  await prepareZXingModule({
    overrides: { wasmBinary: datei.buffer.slice(datei.byteOffset, datei.byteOffset + datei.byteLength) },
    fireImmediately: true,
  })
  const ergebnis = await writeBarcode(text, { format: 'QRCode', scale })
  if (!ergebnis.image) throw new Error(ergebnis.error)
  return new Uint8Array(await ergebnis.image.arrayBuffer())
}

describe('QR-Codes lesen', () => {
  let arbeit = ''
  const echtesFetch = globalThis.fetch

  before(async () => {
    arbeit = await mkdtemp(join(tmpdir(), 'manager-qr-test-'))
    // Das Modul darf nie etwas aus dem Netz holen – auf dem NAS gäbe es
    // sonst bei jedem Start einen Aufruf ins Internet.
    globalThis.fetch = () => Promise.reject(new Error('fetch ist hier verboten'))
  })

  after(async () => {
    globalThis.fetch = echtesFetch
    await rm(arbeit, { recursive: true, force: true })
  })

  it('findet den Code in einem Bild, mit Inhalt und Lage', async () => {
    const funde = await qrAusBild(await qrBild(LINK, 8), 1)
    assert.equal(funde.length, 1)
    assert.equal(funde[0]?.text, LINK)
    assert.equal(funde[0]?.seite, 1)
    // Das Bild ist nichts als der Code samt Rand: Er füllt fast alles.
    const lage = funde[0]?.lage
    assert.ok(lage)
    assert.ok(lage.breite > 0.7 && lage.hoehe > 0.7, JSON.stringify(lage))
  })

  it('gibt ohne Code eine leere Liste', async () => {
    const pfad = join(arbeit, 'notiz.txt')
    await writeFile(pfad, 'Nur Text, kein Code.')
    assert.deepEqual(await qrCodesLesen(pfad, 'text/plain'), [])
  })

  it(
    'findet den Code auf der richtigen Seite eines PDFs und weiss, wo er steht',
    { skip: hatPdftoppm() ? false : 'pdftoppm fehlt' },
    async () => {
      const doc = await PDFDocument.create()
      const schrift = await doc.embedFont(StandardFonts.Helvetica)
      const code = await doc.embedPng(await qrBild(LINK, 6))

      // Seite 1 ohne Code, Seite 2 mit einem von 2 cm – wie auf einem Brief.
      doc.addPage([595, 842]).drawText('Seite eins', { x: 60, y: 760, size: 14, font: schrift })
      const zwei = doc.addPage([595, 842])
      zwei.drawText('Bitte den QR-Code scannen', { x: 60, y: 760, size: 14, font: schrift })
      zwei.drawImage(code, { x: 360, y: 420, width: 57, height: 57 })

      const pfad = join(arbeit, 'brief.pdf')
      await writeFile(pfad, await doc.save())

      const funde = await qrCodesLesen(pfad, 'application/pdf')
      assert.equal(funde.length, 1)
      assert.equal(funde[0]?.text, LINK)
      assert.equal(funde[0]?.seite, 2)

      // In Anteilen der Seite, von oben links gemessen: Der Code beginnt
      // bei x = 360/595 und, weil PDF von unten misst, bei y = (842-477)/842.
      const lage = funde[0]?.lage
      assert.ok(lage)
      assert.ok(Math.abs(lage.x - 360 / 595) < 0.02, `x ${lage.x}`)
      assert.ok(Math.abs(lage.y - (842 - 477) / 842) < 0.02, `y ${lage.y}`)
      assert.ok(Math.abs(lage.breite - 57 / 595) < 0.02, `breite ${lage.breite}`)
    },
  )
})
