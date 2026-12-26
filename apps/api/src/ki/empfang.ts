/**
 * Eine Datei zur nächsten Frage entgegennehmen, von der Seite „KI Assistent"
 * oder aus dem Android-Widget.
 *
 * Bei Bildern kommen neben dem Original (`datei`) die Fassungen für die KI mit
 * (`bild`): Umrechnen kann das Telefon, der Server hat keine Bildbibliothek.
 */
import { randomUUID } from 'node:crypto'

import {
  ALLOWED_FILES_LABEL,
  API_ERROR_CODES,
  isAllowedMimeType,
  KI_BILDER_JE_DATEI,
  KI_DATEIEN_JE_FRAGE,
  MAX_UPLOAD_BYTES,
  uploadMimeType,
} from '@manager/shared'
import type { FastifyReply, FastifyRequest } from 'fastify'

import { apiError } from '../lib/errors.js'
import { discardUpload, storeTemporarily, type StoredUpload } from '../lib/storage.js'
import { nimmDateiAuf, toApiDatei, wartendeDateien } from './dateien.js'
import { holeGespraech } from './gespraech.js'
import type { Platz } from './umgebung.js'
import { KiFehler } from './zugang.js'

/** Ein für die KI verkleinertes Bild. Die App bleibt weit darunter. */
const MAX_BILD_BYTES = 4 * 1024 * 1024

export async function empfangeDatei(
  request: FastifyRequest,
  reply: FastifyReply,
  platz: Platz,
): Promise<FastifyReply> {
  let stored: StoredUpload | null = null
  let name = ''
  let mimeType = ''
  const bilder: Buffer[] = []
  try {
    const teile = request.parts({
      limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 + KI_BILDER_JE_DATEI },
    })
    for await (const teil of teile) {
      if (teil.type !== 'file') continue
      if (teil.fieldname === 'bild') {
        const daten = await teil.toBuffer()
        const istJpeg = daten.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
        if (istJpeg && daten.length <= MAX_BILD_BYTES) bilder.push(daten)
        continue
      }
      const typ = uploadMimeType(teil.mimetype, teil.filename)
      if (stored || !isAllowedMimeType(typ)) {
        // Den Datenstrom trotzdem leeren, sonst wartet der Client ewig.
        teil.file.resume()
        mimeType ||= typ || 'unbekannt'
        continue
      }
      mimeType = typ
      name = teil.filename
      stored = await storeTemporarily(platz.bereich, teil.file, randomUUID())
      if (teil.file.truncated) {
        throw new KiFehler(
          `Die Datei ist grösser als ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB.`,
          'datei',
        )
      }
    }
    if (!stored) {
      throw new KiFehler(
        mimeType
          ? `Dateityp ${mimeType} wird nicht unterstützt. Erlaubt sind ${ALLOWED_FILES_LABEL}.`
          : 'Keine Datei empfangen.',
        'datei',
      )
    }

    const gespraech = await holeGespraech(platz)
    if ((await wartendeDateien(gespraech.id)).length >= KI_DATEIEN_JE_FRAGE) {
      throw new KiFehler(`Höchstens ${KI_DATEIEN_JE_FRAGE} Dateien auf einmal.`, 'datei')
    }
    const row = await nimmDateiAuf(gespraech.id, platz.bereich, {
      name,
      mimeType,
      stored,
      bilder,
    })
    return await reply.status(201).send({ datei: toApiDatei(row) })
  } catch (error) {
    if (stored) await discardUpload(stored.tempPath)
    if (!(error instanceof KiFehler)) throw error
    return reply.status(400).send(apiError(API_ERROR_CODES.validationFailed, error.message))
  }
}
