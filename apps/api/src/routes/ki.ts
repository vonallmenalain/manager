import { PassThrough } from 'node:stream'

import {
  API_ERROR_CODES,
  bereichSchema,
  DEFAULT_BEREICH,
  kiFrageSchema,
  kiSchluesselSchema,
  type KiStand,
  type KiZeile,
} from '@manager/shared'
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { SESSION_COOKIE } from '../auth/session.js'
import {
  aktionenVon,
  bestaetige,
  findeAktion,
  nimmZurueck,
  toApiAktion,
  verwirf,
} from '../ki/aktionen.js'
import { abzuholen } from '../ki/auftraege.js'
import { loescheDatei, toApiDatei, wartendeDateien } from '../ki/dateien.js'
import { empfangeDatei } from '../ki/empfang.js'
import { ladeGespraech, loescheGespraech } from '../ki/gespraech.js'
import { brichAlleAb, laufVon, starteLauf, type Lauf } from '../ki/lauf.js'
import { umgebungFuer, type Person, type Platz } from '../ki/umgebung.js'
import { WerkzeugFehler } from '../ki/werkzeuge/index.js'
import {
  ausOderNull,
  entferneSchluessel,
  hinterlegeSchluessel,
  KiFehler,
  verbrauch,
} from '../ki/zugang.js'
import { apiError, notFound, unauthorized, validationError } from '../lib/errors.js'

/**
 * Cloudflare trennt eine Verbindung, auf der hundert Sekunden nichts kommt –
 * und die KI denkt manchmal eine Weile nach.
 */
const PULS_MS = 5000

/**
 * `?bereich=docbase` heisst: aus der DocBase gefragt. Ohne Angabe gilt wie
 * überall der Haushalt. Etwas anderes wird abgelehnt und nicht still als
 * Haushalt gelesen – der Bereich entscheidet, woran der Assistent herankommt.
 */
const platzSchema = z.object({ bereich: bereichSchema.default(DEFAULT_BEREICH) })

function personVon(request: FastifyRequest): Person | null {
  const sitzung = request.cookies[SESSION_COOKIE]
  if (!request.user || !sitzung) return null
  const { bereich } = platzSchema.parse(request.query)
  return { userId: request.user.id, bereich, name: request.user.name, sitzung }
}

async function standFuer(platz: Platz, nochmals = false): Promise<KiStand> {
  const gespraech = await ladeGespraech(platz)
  const lauf = laufVon(platz)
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
  fastify.addHook('preHandler', async (request, reply) => {
    const parsed = platzSchema.safeParse(request.query)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))
  })
  // Beim Update hält Watchtower den Container an. Ein offener Strom hielte ihn auf.
  fastify.addHook('preClose', async () => brichAlleAb())

  fastify.get('/api/ki', async (request, reply) => {
    const person = personVon(request)
    if (!person) return reply.status(401).send(unauthorized())
    return reply.send(await standFuer(person))
  })

  /** „Nochmals versuchen", nachdem beim Anbieter etwas in Ordnung gebracht wurde. */
  fastify.post('/api/ki/pruefen', async (request, reply) => {
    const person = personVon(request)
    if (!person) return reply.status(401).send(unauthorized())
    return reply.send(await standFuer(person, true))
  })

  // ------------------------------------------------------------ Gespräch

  fastify.post('/api/ki/fragen', async (request, reply) => {
    const person = personVon(request)
    if (!person) return reply.status(401).send(unauthorized())

    const parsed = kiFrageSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))
    if (!parsed.data.frage) {
      const gespraech = await ladeGespraech(person)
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

  /**
   * Ein Auftrag aus dem Android-Widget (routes/widget.ts). Die Seite holt ihn
   * ab und stellt ihn als gewöhnliche Frage. Er lässt sich nur einmal abholen:
   * Neu geladen oder aus dem Verlauf geöffnet darf die Seite ihn nicht nochmals
   * ausführen.
   */
  fastify.post('/api/ki/auftraege/:id', async (request, reply) => {
    const person = personVon(request)
    if (!person) return reply.status(401).send(unauthorized())
    const { id } = request.params as { id: string }
    const auftrag = abzuholen.hole(id, person.userId)
    return auftrag
      ? reply.send(auftrag)
      : reply
          .status(404)
          .send(notFound('Der Auftrag aus dem Widget ist abgelaufen oder gehört zu einem anderen Konto.'))
  })

  /** Wieder zuhören, nachdem die Verbindung weg war. 204: Es läuft nichts mehr. */
  fastify.get('/api/ki/lauf', async (request, reply) => {
    const person = personVon(request)
    if (!person) return reply.status(401).send(unauthorized())
    const lauf = laufVon(person)
    return lauf ? erzaehle(reply, lauf) : reply.status(204).send()
  })

  fastify.post('/api/ki/stopp', async (request, reply) => {
    const person = personVon(request)
    if (!person) return reply.status(401).send(unauthorized())
    laufVon(person)?.brichAb()
    return reply.status(204).send()
  })

  fastify.delete('/api/ki/gespraech', async (request, reply) => {
    const person = personVon(request)
    if (!person) return reply.status(401).send(unauthorized())
    const lauf = laufVon(person)
    if (lauf) {
      lauf.brichAb()
      await lauf.ende
    }
    await loescheGespraech(person)
    return reply.send(await standFuer(person))
  })

  // ------------------------------------------------------------- Dateien

  fastify.post('/api/ki/dateien', async (request, reply) => {
    const person = personVon(request)
    if (!person) return reply.status(401).send(unauthorized())

    return empfangeDatei(request, reply, person)
  })

  fastify.delete('/api/ki/dateien/:id', async (request, reply) => {
    const person = personVon(request)
    if (!person) return reply.status(401).send(unauthorized())
    const { id } = request.params as { id: string }
    const gespraech = await ladeGespraech(person)
    const wartend = gespraech ? await wartendeDateien(gespraech.id) : []
    const datei = wartend.find((kandidat) => kandidat.id === id)
    // Während die Frage läuft, gehört die Datei schon dazu.
    if (!datei || laufVon(person)) return reply.status(404).send(notFound('Datei nicht gefunden.'))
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

    // Es zählt, wo die Karte entstanden ist, und nicht, woher der Klick kommt.
    const { gespraechId, bereich } = aktion
    const u = umgebungFuer(fastify, { ...person, bereich }, gespraechId, true)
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
      const person = personVon(request)
      if (!person) return reply.status(401).send(unauthorized())
      const parsed = kiSchluesselSchema.safeParse(request.body)
      if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

      try {
        const aus = await hinterlegeSchluessel(parsed.data.schluessel, person.userId)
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
      return reply.send(await standFuer(person))
    },
  )

  fastify.delete(
    '/api/ki/schluessel',
    { preHandler: fastify.requireAdmin },
    async (request, reply) => {
      const person = personVon(request)
      if (!person) return reply.status(401).send(unauthorized())
      await entferneSchluessel(person.userId)
      return reply.send(await standFuer(person))
    },
  )
}

export default kiRoutes
