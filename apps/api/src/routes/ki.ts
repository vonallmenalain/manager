import { randomUUID } from 'node:crypto'
import { PassThrough } from 'node:stream'

import {
  ALLOWED_FILES_LABEL,
  API_ERROR_CODES,
  DEFAULT_BEREICH,
  isAllowedMimeType,
  KI_BILDER_JE_DATEI,
  KI_DATEIEN_JE_FRAGE,
  kiFrageSchema,
  kiSchluesselSchema,
  MAX_UPLOAD_BYTES,
  uploadMimeType,
  type KiStand,
  type KiZeile,
} from '@manager/shared'
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'

import { SESSION_COOKIE } from '../auth/session.js'
import {
  aktionenVon,
  bestaetige,
  findeAktion,
  nimmZurueck,
  toApiAktion,
  verwirf,
} from '../ki/aktionen.js'
import { loescheDatei, nimmDateiAuf, toApiDatei, wartendeDateien } from '../ki/dateien.js'
import { holeGespraech, ladeGespraech, loescheGespraech } from '../ki/gespraech.js'
import { brichAlleAb, laufVon, starteLauf, type Lauf } from '../ki/lauf.js'
import { umgebungFuer, type Person } from '../ki/umgebung.js'
import { WerkzeugFehler } from '../ki/werkzeuge/index.js'
import {
  ausOderNull,
  entferneSchluessel,
  hinterlegeSchluessel,
  KiFehler,
  verbrauch,
} from '../ki/zugang.js'
import { apiError, notFound, unauthorized, validationError } from '../lib/errors.js'
import { discardUpload, storeTemporarily, type StoredUpload } from '../lib/storage.js'

/**
 * Cloudflare trennt eine Verbindung, auf der hundert Sekunden nichts kommt –
 * und die KI denkt manchmal eine Weile nach.
 */
const PULS_MS = 5000
/** Ein für die KI verkleinertes Bild. Die App bleibt weit darunter. */
const MAX_BILD_BYTES = 4 * 1024 * 1024

function personVon(request: FastifyRequest): Person | null {
  const sitzung = request.cookies[SESSION_COOKIE]
  return request.user && sitzung
    ? { userId: request.user.id, name: request.user.name, sitzung }
    : null
}

async function standFuer(userId: string, nochmals = false): Promise<KiStand> {
  const gespraech = await ladeGespraech(userId)
  const lauf = laufVon(userId)
  return {
    aus: await ausOderNull(nochmals),
    verbrauch: await verbrauch(),
    laeuft: lauf !== undefined,
    // Was gerade läuft, erzählt der Strom. Hier stünde es ein zweites Mal.
    verlauf: gespraech?.verlauf.filter((eintrag) => eintrag.id !== lauf?.eintragId) ?? [],
    aktionen: gespraech ? (await aktionenVon(gespraech.id)).map(toApiAktion) : [],
    dateien: gespraech && !lauf ? (await wartendeDateien(gespraech.id)).map(toApiDatei) : [],
  }
}

/** Die Antwort Zeile für Zeile, solange jemand zuhört. Der Lauf geht auch ohne weiter. */
function erzaehle(reply: FastifyReply, lauf: Lauf): FastifyReply {
  const strom = new PassThrough()
  const schreibe = (zeile: KiZeile): boolean => strom.write(`${JSON.stringify(zeile)}\n`)
  const puls = setInterval(() => schreibe({ art: 'puls' }), PULS_MS)
  const weg = lauf.hoere((zeile) => {
    if (zeile) schreibe(zeile)
    else strom.end()
  })
  strom.on('close', () => {
    clearInterval(puls)
    weg()
  })
  return reply
    .header('content-type', 'application/x-ndjson; charset=utf-8')
    .header('cache-control', 'no-store')
    .send(strom)
}

const kiRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('onRequest', fastify.requireAuth)
  // Beim Update hält Watchtower den Container an. Ein offener Strom hielte ihn auf.
  fastify.addHook('preClose', async () => brichAlleAb())

  fastify.get('/api/ki', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())
    return reply.send(await standFuer(user.id))
  })

  /** „Nochmals versuchen", nachdem beim Anbieter etwas in Ordnung gebracht wurde. */
  fastify.post('/api/ki/pruefen', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())
    return reply.send(await standFuer(user.id, true))
  })

  // ------------------------------------------------------------ Gespräch

  fastify.post('/api/ki/fragen', async (request, reply) => {
    const person = personVon(request)
    if (!person) return reply.status(401).send(unauthorized())

    const parsed = kiFrageSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))
    if (!parsed.data.frage) {
      const gespraech = await ladeGespraech(person.userId)
      const dateien = gespraech ? await wartendeDateien(gespraech.id) : []
      if (dateien.length === 0) {
        return reply
          .status(400)
          .send(apiError(API_ERROR_CODES.validationFailed, 'Bitte zuerst etwas eingeben.'))
      }
    }

    const lauf = starteLauf({ app: fastify, person, frage: parsed.data })
    if (!lauf) {
      return reply
        .status(409)
        .send(apiError('busy', 'Der KI Assistent beantwortet noch deine letzte Frage.'))
    }
    return erzaehle(reply, lauf)
  })

  /** Wieder zuhören, nachdem die Verbindung weg war. 204: Es läuft nichts mehr. */
  fastify.get('/api/ki/lauf', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())
    const lauf = laufVon(user.id)
    return lauf ? erzaehle(reply, lauf) : reply.status(204).send()
  })

  fastify.post('/api/ki/stopp', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())
    laufVon(user.id)?.brichAb()
    return reply.status(204).send()
  })

  fastify.delete('/api/ki/gespraech', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())
    const lauf = laufVon(user.id)
    if (lauf) {
      lauf.brichAb()
      await lauf.ende
    }
    await loescheGespraech(user.id)
    return reply.send(await standFuer(user.id))
  })

  // ------------------------------------------------------------- Dateien

  /**
   * Eine Datei zur nächsten Frage. Bei Bildern schickt die App neben dem
   * Original (`datei`) die Fassungen für die KI mit (`bild`): Umrechnen kann
   * das Telefon, der Server hat keine Bildbibliothek.
   */
  fastify.post('/api/ki/dateien', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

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
        stored = await storeTemporarily(DEFAULT_BEREICH, teil.file, randomUUID())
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

      const gespraech = await holeGespraech(user.id)
      if ((await wartendeDateien(gespraech.id)).length >= KI_DATEIEN_JE_FRAGE) {
        throw new KiFehler(`Höchstens ${KI_DATEIEN_JE_FRAGE} Dateien auf einmal.`, 'datei')
      }
      const row = await nimmDateiAuf(gespraech.id, { name, mimeType, stored, bilder })
      return await reply.status(201).send({ datei: toApiDatei(row) })
    } catch (error) {
      if (stored) await discardUpload(stored.tempPath)
      if (!(error instanceof KiFehler)) throw error
      return reply.status(400).send(apiError(API_ERROR_CODES.validationFailed, error.message))
    }
  })

  fastify.delete('/api/ki/dateien/:id', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())
    const { id } = request.params as { id: string }
    const gespraech = await ladeGespraech(user.id)
    const wartend = gespraech ? await wartendeDateien(gespraech.id) : []
    const datei = wartend.find((kandidat) => kandidat.id === id)
    // Während die Frage läuft, gehört die Datei schon dazu.
    if (!datei || laufVon(user.id)) return reply.status(404).send(notFound('Datei nicht gefunden.'))
    await loescheDatei(datei)
    return reply.status(204).send()
  })

  // -------------------------------------------------------------- Karten

  fastify.post('/api/ki/aktionen/:id/:was', async (request, reply) => {
    const person = personVon(request)
    if (!person) return reply.status(401).send(unauthorized())
    const { id, was } = request.params as { id: string; was: string }
    const aktion = await findeAktion(id, person.userId)
    if (!aktion || !['bestaetigen', 'verwerfen', 'rueckgaengig'].includes(was)) {
      return reply.status(404).send(notFound('Vorschlag nicht gefunden.'))
    }

    const u = umgebungFuer(fastify, person, aktion.gespraechId, true)
    try {
      const danach =
        was === 'bestaetigen'
          ? await bestaetige(id, u)
          : was === 'verwerfen'
            ? await verwirf(id)
            : await nimmZurueck(id, u.ruf)
      return await reply.send({ aktion: toApiAktion(danach) })
    } catch (error) {
      if (!(error instanceof WerkzeugFehler)) throw error
      return reply.status(409).send(apiError(API_ERROR_CODES.validationFailed, error.message))
    }
  })

  // -------------------------------------------------------------- Zugang

  fastify.put(
    '/api/ki/schluessel',
    { preHandler: fastify.requireAdmin },
    async (request, reply) => {
      const user = request.user
      if (!user) return reply.status(401).send(unauthorized())
      const parsed = kiSchluesselSchema.safeParse(request.body)
      if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

      try {
        const aus = await hinterlegeSchluessel(parsed.data.schluessel, user.id)
        if (aus?.grund === 'zugang') {
          const meldung = `Der Anbieter lehnt diesen Schlüssel ab.${aus.meldung ? ` (${aus.meldung})` : ''}`
          return await reply
            .status(400)
            .send(apiError(API_ERROR_CODES.validationFailed, meldung, { schluessel: meldung }))
        }
      } catch (error) {
        if (!(error instanceof KiFehler)) throw error
        return reply.status(503).send(apiError(API_ERROR_CODES.internal, error.message))
      }
      return reply.send(await standFuer(user.id))
    },
  )

  fastify.delete(
    '/api/ki/schluessel',
    { preHandler: fastify.requireAdmin },
    async (request, reply) => {
      const user = request.user
      if (!user) return reply.status(401).send(unauthorized())
      await entferneSchluessel(user.id)
      return reply.send(await standFuer(user.id))
    },
  )
}

export default kiRoutes
