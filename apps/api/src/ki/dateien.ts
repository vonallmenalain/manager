/**
 * Die Dateien eines Gesprächs: das Original und, bei Bildern, die Fassungen,
 * die der Browser für die KI verkleinert hat.
 *
 * Sie liegen in der Ablage ihres Bereichs unter `.ki`, nicht in `.tmp`: Dort
 * räumt der Server nach sechs Stunden auf, ein Gespräch darf aber länger dauern.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  BEREICHE,
  formatFileSize,
  KI_BILDER_MAX,
  type Bereich,
  type KiDatei,
  type KiLesbar,
} from '@manager/shared'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'

import { db } from '../db/index.js'
import { kiDateien, type KiDateiRow } from '../db/schema.js'
import { extractPdfText } from '../lib/pdf-text.js'
import { storageRoot, type StoredUpload } from '../lib/storage.js'
import { ALTE_OFFICE_TYPEN, eingebetteterText } from '../ocr/office.js'
import { KiFehler } from './zugang.js'

const ordnerVon = (bereich: Bereich): string => join(storageRoot(bereich), '.ki')

/**
 * Grössere PDF sieht die KI nicht an. Der Anbieter nimmt höchstens 32 MB je
 * Anfrage an, Base64 braucht ein Drittel mehr Platz, und das ganze Gespräch
 * geht jedes Mal mit.
 */
const MAX_PDF_BYTES = 10 * 1024 * 1024
/** Alle PDF und Bilder eines Gesprächs zusammen. */
const MAX_GESPRAECH_BYTES = 20 * 1024 * 1024
/** Mehr Text aus einer Word- oder Excel-Datei liest die KI nicht. */
const MAX_TEXT = 60_000

/** So viele Tokens braucht ein Bild höchstens, siehe lib/kiBilder.ts in der App. */
export const BILD_TOKENS = 4900

type Ablageort = Pick<KiDateiRow, 'id' | 'bereich'>

export function originalPfad({ id, bereich }: Ablageort): string {
  return join(ordnerVon(bereich as Bereich), id)
}

function bildPfad(ort: Ablageort, index: number): string {
  return `${originalPfad(ort)}-${index}.jpg`
}

/** Steht in `tokens`, wenn die KI ein PDF nicht im Original ansehen kann. */
const NUR_TEXT = -1

export function lesbarkeit(
  datei: Pick<KiDateiRow, 'mimeType' | 'bilder' | 'sizeBytes' | 'tokens'>,
): KiLesbar {
  if (datei.bilder > 0) return 'bild'
  if (datei.mimeType === 'application/pdf') {
    // Zu gross, zu lang oder geschützt: Dann bleibt, was sich als Text
    // herausziehen lässt. Zum Ablegen genügt das meistens.
    return datei.sizeBytes <= MAX_PDF_BYTES && datei.tokens !== NUR_TEXT ? 'pdf' : 'text'
  }
  if (datei.mimeType.startsWith('image/') || ALTE_OFFICE_TYPEN.has(datei.mimeType)) return 'nein'
  return 'text'
}

export function toApiDatei(row: KiDateiRow): KiDatei {
  return {
    id: row.id,
    nr: row.nr,
    name: row.name,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    lesbar: lesbarkeit(row),
    documentId: row.documentId,
  }
}

export async function dateienVon(gespraechId: string): Promise<KiDateiRow[]> {
  return db
    .select()
    .from(kiDateien)
    .where(eq(kiDateien.gespraechId, gespraechId))
    .orderBy(asc(kiDateien.nr))
}

/** Hochgeladen, aber noch mit keiner Frage verschickt. */
export async function wartendeDateien(gespraechId: string): Promise<KiDateiRow[]> {
  return db
    .select()
    .from(kiDateien)
    .where(and(eq(kiDateien.gespraechId, gespraechId), isNull(kiDateien.frageId)))
    .orderBy(asc(kiDateien.nr))
}

/** Aus einem hochgeladenen Original samt Bildern wird eine Datei des Gesprächs. */
export async function nimmDateiAuf(
  gespraechId: string,
  bereich: Bereich,
  datei: { name: string; mimeType: string; stored: StoredUpload; bilder: readonly Buffer[] },
): Promise<KiDateiRow> {
  const vorhanden = await dateienVon(gespraechId)
  const bilder = vorhanden.reduce((summe, row) => summe + row.bilder, 0) + datei.bilder.length
  if (bilder > KI_BILDER_MAX) {
    throw new KiFehler(
      'Das Gespräch enthält zu viele Bilder. Bitte ein neues beginnen.',
      'neu',
    )
  }

  const ort = { id: randomUUID(), bereich }
  await mkdir(ordnerVon(bereich), { recursive: true })
  await rename(datei.stored.tempPath, originalPfad(ort))
  for (const [index, bild] of datei.bilder.entries()) await writeFile(bildPfad(ort, index), bild)

  const inserted = await db
    .insert(kiDateien)
    .values({
      ...ort,
      gespraechId,
      // In derselben Anweisung gezählt: Mehrere Dateien kommen gleichzeitig an.
      nr: sql`(SELECT coalesce(max(${kiDateien.nr}), 0) + 1 FROM ${kiDateien} WHERE ${kiDateien.gespraechId} = ${gespraechId})`,
      name: datei.name,
      mimeType: datei.mimeType,
      sizeBytes: datei.stored.sizeBytes,
      sha256: datei.stored.sha256,
      bilder: datei.bilder.length,
    })
    .returning()
  const row = inserted[0]
  if (!row) throw new Error('Datei konnte nicht gespeichert werden')
  return row
}

export async function loescheDatei(row: KiDateiRow): Promise<void> {
  await db.delete(kiDateien).where(eq(kiDateien.id, row.id))
  await rm(originalPfad(row), { force: true })
  for (let index = 0; index < row.bilder; index++) {
    await rm(bildPfad(row, index), { force: true })
  }
}

/** Dateien ohne Zeile in der Datenbank – Reste eines gelöschten Gesprächs. */
export async function raeumeOrdnerAuf(mindestalterMs: number): Promise<number> {
  const bekannt = new Set((await db.select({ id: kiDateien.id }).from(kiDateien)).map((r) => r.id))
  let entfernt = 0
  for (const ordner of BEREICHE.map(ordnerVon)) {
    try {
      for (const name of await readdir(ordner)) {
        if (bekannt.has(name.slice(0, 36))) continue
        const pfad = join(ordner, name)
        if (Date.now() - (await stat(pfad)).mtimeMs < mindestalterMs) continue
        await rm(pfad, { force: true })
        entfernt += 1
      }
    } catch {
      // Der Ordner entsteht erst mit der ersten Datei.
    }
  }
  return entfernt
}

// ------------------------------------------------------- Für die Anfrage

/** Wo im gespeicherten Gespräch eine Datei steht. Der Inhalt kommt beim Senden dazu. */
export interface DateiPlatz {
  type: 'ki_datei'
  id: string
}

export type Dateiblock =
  | { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg'; data: string } }
  | {
      type: 'document'
      title: string
      source:
        | { type: 'base64'; media_type: 'application/pdf'; data: string }
        | { type: 'text'; media_type: 'text/plain'; data: string }
    }

/**
 * Die Datei, wie die KI sie sieht. Dieselbe Datei ergibt immer dieselben
 * Blöcke – sonst passte der Zwischenspeicher des Anbieters nicht mehr, und
 * jede Runde kostete das ganze Gespräch von vorn.
 */
export async function blockFuer(row: KiDateiRow): Promise<Dateiblock[]> {
  switch (lesbarkeit(row)) {
    case 'bild': {
      const bilder: Dateiblock[] = []
      for (let index = 0; index < row.bilder; index++) {
        const data = (await readFile(bildPfad(row, index))).toString('base64')
        bilder.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })
      }
      return bilder
    }
    case 'pdf': {
      const data = (await readFile(originalPfad(row))).toString('base64')
      return [
        {
          type: 'document',
          title: row.name.slice(0, 200),
          source: { type: 'base64', media_type: 'application/pdf', data },
        },
      ]
    }
    case 'text': {
      const text = await lies(row)
      if (!text.trim()) return []
      return [
        {
          type: 'document',
          title: row.name.slice(0, 200),
          source: { type: 'text', media_type: 'text/plain', data: text.slice(0, MAX_TEXT) },
        },
      ]
    }
    case 'nein':
      return []
  }
}

async function lies(row: KiDateiRow): Promise<string> {
  try {
    if (row.mimeType === 'application/pdf') return extractPdfText(await readFile(originalPfad(row)))
    return (await eingebetteterText(originalPfad(row), row.mimeType)) ?? ''
  } catch {
    // Geschützt oder beschädigt: Ablegen lässt sie sich trotzdem.
    return ''
  }
}

/** Ein Satz je Datei für die KI – sie spricht sie mit „D1" an. */
export function beschreibe(row: KiDateiRow): string {
  const art: Record<KiLesbar, string> = {
    bild: row.bilder > 1 ? `Bild in ${row.bilder} Ausschnitten von oben nach unten` : 'Bild',
    pdf: 'PDF',
    text: 'du siehst nur ihren Text, falls sie welchen enthält',
    nein: 'du kannst sie nicht ansehen, nur ablegen',
  }
  return `D${row.nr}: „${row.name}" (${formatFileSize(row.sizeBytes)}, ${art[lesbarkeit(row)]})`
}

/** Wie viele Tokens ein PDF braucht; null, wenn die KI es nicht im Original ansehen kann. */
export async function merkeTokens(row: KiDateiRow, tokens: number | null): Promise<KiDateiRow> {
  const wert = tokens ?? NUR_TEXT
  await db.update(kiDateien).set({ tokens: wert }).where(eq(kiDateien.id, row.id))
  return { ...row, tokens: wert }
}

/** Passt noch eine Datei ins Gespräch? Bilder zählen mit ihrer verkleinerten Fassung. */
export async function pruefeUmfang(rows: readonly KiDateiRow[]): Promise<void> {
  let bytes = 0
  for (const row of rows) {
    if (lesbarkeit(row) === 'pdf') bytes += row.sizeBytes
    for (let index = 0; index < row.bilder; index++) {
      bytes += (await stat(bildPfad(row, index))).size
    }
  }
  if (bytes > MAX_GESPRAECH_BYTES) {
    throw new KiFehler(
      'Die Dateien in diesem Gespräch sind zusammen zu gross. Bitte ein neues beginnen.',
      'neu',
    )
  }
}
