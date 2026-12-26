import { randomUUID } from 'node:crypto'

import {
  API_ERROR_CODES,
  clientIdSchema,
  kiAuftragSchema,
  NOTE_BODY_MAX,
  NOTE_TITLE_MAX,
  normalizeForSearch,
  type NoteKind,
} from '@manager/shared'
import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { db } from '../db/index.js'
import {
  notes,
  shoppingItems,
  users,
  widgetGeraete,
  type NoteRow,
  type User,
} from '../db/schema.js'
import { abzuholen } from '../ki/auftraege.js'
import { empfangeDatei } from '../ki/empfang.js'
import { apiError, notFound, unauthorized, validationError } from '../lib/errors.js'
import { notDeleted, searchTextFor, topSortOrder, visibleTo } from '../lib/note-queries.js'
import { listSections } from '../lib/sections.js'
import { guessSectionId, rememberedSection } from '../lib/shopping-items.js'
import {
  bearerSchluessel,
  einkaufNachAbteilung,
  geraeteName,
  hashSchluessel,
  kopplungen,
  neuerSchluessel,
  notizVorschau,
} from '../lib/widget.js'

/**
 * Die Widgets auf dem Android-Startbildschirm (android/README.md).
 *
 * Zwei Arten von Routen:
 *
 * - Die App (mit Sitzungs-Cookie) holt einen Kopplungscode und verwaltet die
 *   verbundenen Telefone: `/api/widget/kopplung`, `/api/widget/geraete`.
 * - Die Widget-App (mit `Authorization: Bearer`) tauscht den Code gegen ihren
 *   Schlüssel und liest und schreibt danach Einkaufsliste und Notizen.
 *
 * Der Schlüssel des Widgets kann bewusst wenig: offene Einträge der
 * Einkaufsliste lesen, hinzufügen und abhaken, Notizen des Haushalts lesen
 * und neue anlegen. Die Ablage, die Finanzen und die DocBase erreicht er
 * nicht – ein verlorenes Telefon soll nicht mehr preisgeben als das, was
 * ohnehin auf seinem Startbildschirm stand.
 *
 * Deshalb beantwortet auch der KI Assistent hier nichts. Das Widget gibt
 * Auftrag und Dateien nur ab; ausgeführt werden sie in der App, mit deren
 * Sitzung (ki/auftraege.ts).
 */

declare module 'fastify' {
  interface FastifyRequest {
    /** Wem das Widget gehört, das gerade fragt – nur auf den Widget-Routen gesetzt. */
    widgetUser?: User
  }
}

const verbindenSchema = z.object({
  code: z.string().min(20).max(200),
  name: z.unknown().optional(),
})

const neuerEintragSchema = z.object({
  id: clientIdSchema.optional(),
  text: z.string().trim().min(1, 'Bitte etwas eingeben').max(120, 'Zu lang'),
})

const abhakenSchema = z.object({ erledigt: z.boolean() })

const notizenQuerySchema = z.object({
  /** Bestimmte Notizen, in dieser Reihenfolge (Komma-getrennt). */
  ids: z
    .string()
    .max(2000)
    .transform((wert) => wert.split(',').map((id) => id.trim()).filter(Boolean).slice(0, 20))
    .optional(),
  /** Sonst die zuletzt bearbeiteten. */
  anzahl: z.coerce.number().int().min(1).max(20).default(3),
  /** Für die Auswahl im Widget: alle, nur Titel und Anfang. */
  alle: z.enum(['1']).optional(),
})

const neueNotizSchema = z.object({
  id: clientIdSchema.optional(),
  titel: z.string().trim().max(NOTE_TITLE_MAX).default(''),
  text: z.string().max(NOTE_BODY_MAX).default(''),
  geteilt: z.boolean().default(false),
})

/** Eine Notiz, wie das Widget sie zeigt. */
function alsWidgetNotiz(row: NoteRow, vorschau = 400) {
  return {
    id: row.id,
    titel: row.title,
    text: notizVorschau(row.kind as NoteKind, row.body, vorschau),
    liste: row.kind === 'liste',
    farbe: row.color,
    geteilt: row.shared,
    angeheftet: row.pinned,
    geaendert: row.updatedAt,
  }
}

const STUNDE_MS = 60 * 60 * 1000

const widgetRoutes: FastifyPluginAsync = async (fastify) => {
  const offeneKopplungen = kopplungen()

  /** Prüft den Schlüssel des Widgets und merkt sich, wem es gehört. */
  async function requireWidget(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const schluessel = bearerSchluessel(request.headers.authorization)
    if (!schluessel) {
      await reply.status(401).send(unauthorized('Das Widget ist nicht verbunden.'))
      return
    }
    const rows = await db
      .select({ geraet: widgetGeraete, user: users })
      .from(widgetGeraete)
      .innerJoin(users, eq(widgetGeraete.userId, users.id))
      .where(eq(widgetGeraete.tokenHash, hashSchluessel(schluessel)))
      .limit(1)
    const row = rows[0]
    if (!row) {
      // Getrennt oder nie verbunden – das Widget zeigt dann „Neu verbinden".
      await reply.status(401).send(unauthorized('Das Widget ist nicht mehr verbunden.'))
      return
    }
    request.widgetUser = row.user

    const zuletzt = row.geraet.lastUsedAt ? Date.parse(row.geraet.lastUsedAt) : 0
    if (Date.now() - zuletzt > STUNDE_MS) {
      await db
        .update(widgetGeraete)
        .set({ lastUsedAt: new Date().toISOString() })
        .where(eq(widgetGeraete.id, row.geraet.id))
    }
  }

  // ---------------------------------------------------------------------
  // Aus der App, mit Sitzung
  // ---------------------------------------------------------------------

  fastify.post(
    '/api/widget/kopplung',
    {
      preHandler: fastify.requireAuth,
      config: { rateLimit: { max: 20, timeWindow: '10 minutes' } },
    },
    async (request, reply) => {
      const user = request.user
      if (!user) return reply.status(401).send(unauthorized())
      return reply.send(offeneKopplungen.ausstellen(user.id))
    },
  )

  fastify.get(
    '/api/widget/geraete',
    { preHandler: fastify.requireAuth },
    async (request, reply) => {
      const user = request.user
      if (!user) return reply.status(401).send(unauthorized())
      const rows = await db
        .select({
          id: widgetGeraete.id,
          name: widgetGeraete.name,
          createdAt: widgetGeraete.createdAt,
          lastUsedAt: widgetGeraete.lastUsedAt,
        })
        .from(widgetGeraete)
        .where(eq(widgetGeraete.userId, user.id))
        .orderBy(desc(widgetGeraete.createdAt))
      return reply.send({ geraete: rows })
    },
  )

  fastify.delete(
    '/api/widget/geraete/:id',
    { preHandler: fastify.requireAuth },
    async (request, reply) => {
      const user = request.user
      if (!user) return reply.status(401).send(unauthorized())
      const { id } = request.params as { id: string }
      // Nur die eigenen: Wer fremde Kennungen rät, trennt damit nichts.
      const deleted = await db
        .delete(widgetGeraete)
        .where(and(eq(widgetGeraete.id, id), eq(widgetGeraete.userId, user.id)))
        .returning({ id: widgetGeraete.id })
      if (deleted.length === 0) return reply.status(404).send(notFound('Gerät nicht gefunden.'))
      return reply.status(204).send()
    },
  )

  // ---------------------------------------------------------------------
  // Aus der Widget-App
  // ---------------------------------------------------------------------

  fastify.post(
    '/api/widget/verbinden',
    { config: { rateLimit: { max: 10, timeWindow: '5 minutes' } } },
    async (request, reply) => {
      const parsed = verbindenSchema.safeParse(request.body)
      if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

      const userId = offeneKopplungen.einloesen(parsed.data.code)
      if (!userId) {
        return reply
          .status(400)
          .send(
            apiError(
              API_ERROR_CODES.kopplungUngueltig,
              'Der Code ist abgelaufen oder schon benutzt. Bitte in der App nochmals auf „Widgets verbinden" tippen.',
            ),
          )
      }

      const user = (await db.select().from(users).where(eq(users.id, userId)).limit(1))[0]
      if (!user) {
        return reply
          .status(400)
          .send(apiError(API_ERROR_CODES.kopplungUngueltig, 'Das Konto gibt es nicht mehr.'))
      }

      const schluessel = neuerSchluessel()
      await db.insert(widgetGeraete).values({
        id: randomUUID(),
        userId,
        name: geraeteName(parsed.data.name),
        tokenHash: hashSchluessel(schluessel),
        lastUsedAt: new Date().toISOString(),
      })
      return reply.status(201).send({ token: schluessel, name: user.name })
    },
  )

  fastify.get('/api/widget/einkauf', { preHandler: requireWidget }, async (_request, reply) => {
    const rows = await db
      .select({
        id: shoppingItems.id,
        text: shoppingItems.text,
        sectionId: shoppingItems.sectionId,
        done: shoppingItems.done,
      })
      .from(shoppingItems)
      .where(eq(shoppingItems.done, false))
      .orderBy(asc(shoppingItems.createdAt))
    const abteilungen = einkaufNachAbteilung(rows, await listSections())
    return reply.send({ abteilungen, offen: rows.length })
  })

  fastify.post('/api/widget/einkauf', { preHandler: requireWidget }, async (request, reply) => {
    const user = request.widgetUser
    if (!user) return reply.status(401).send(unauthorized())
    const parsed = neuerEintragSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    // Dieselbe Einsortierung wie in der App: zuerst das Gemerkte, dann geraten.
    const normalized = normalizeForSearch(parsed.data.text)
    const sectionId =
      (await rememberedSection(normalized)) ??
      guessSectionId(await listSections(), parsed.data.text)
    if (!sectionId) throw new Error('Es gibt keine Abteilung, in die der Eintrag passt')

    const id = parsed.data.id ?? randomUUID()
    const inserted = await db
      .insert(shoppingItems)
      .values({
        id,
        text: parsed.data.text,
        normalizedText: normalized,
        sectionId,
        createdBy: user.id,
      })
      // Das Widget wiederholt eine Anfrage, deren Antwort verloren ging, mit
      // derselben Kennung – der Eintrag soll trotzdem nur einmal dastehen.
      .onConflictDoNothing()
      .returning({ id: shoppingItems.id, text: shoppingItems.text })
    const row = inserted[0]
    return reply.status(row ? 201 : 200).send({ eintrag: row ?? { id, text: parsed.data.text } })
  })

  fastify.patch(
    '/api/widget/einkauf/:id',
    { preHandler: requireWidget },
    async (request, reply) => {
      const user = request.widgetUser
      if (!user) return reply.status(401).send(unauthorized())
      const { id } = request.params as { id: string }
      const parsed = abhakenSchema.safeParse(request.body)
      if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

      const erledigt = parsed.data.erledigt
      const updated = await db
        .update(shoppingItems)
        .set({
          done: erledigt,
          // Wie in der App: Wer abhakt, wird festgehalten.
          doneBy: erledigt ? user.id : null,
          doneAt: erledigt ? new Date().toISOString() : null,
        })
        .where(eq(shoppingItems.id, id))
        .returning({ id: shoppingItems.id })
      if (updated.length === 0) return reply.status(404).send(notFound('Eintrag nicht gefunden.'))
      return reply.status(204).send()
    },
  )

  fastify.get('/api/widget/notizen', { preHandler: requireWidget }, async (request, reply) => {
    const user = request.widgetUser
    if (!user) return reply.status(401).send(unauthorized())
    const parsed = notizenQuerySchema.safeParse(request.query)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    // Nur die Notizen des Haushalts – die DocBase erreicht das Widget nie.
    const sichtbar = and(visibleTo(user.id), eq(notes.bereich, 'manager'), notDeleted())

    if (parsed.data.alle) {
      const rows = await db
        .select()
        .from(notes)
        .where(sichtbar)
        .orderBy(desc(notes.pinned), desc(notes.updatedAt))
        .limit(300)
      return reply.send({ notizen: rows.map((row) => alsWidgetNotiz(row, 120)) })
    }

    if (parsed.data.ids) {
      const ids = parsed.data.ids
      if (ids.length === 0) return reply.send({ notizen: [] })
      const rows = await db
        .select()
        .from(notes)
        .where(and(sichtbar, inArray(notes.id, ids)))
      // In der gewählten Reihenfolge; Gelöschtes fehlt einfach.
      const nachId = new Map(rows.map((row) => [row.id, row]))
      const notizen = ids.flatMap((id) => {
        const row = nachId.get(id)
        return row ? [alsWidgetNotiz(row)] : []
      })
      return reply.send({ notizen })
    }

    const rows = await db
      .select()
      .from(notes)
      .where(sichtbar)
      // Die zuletzt bearbeiteten, ohne Rücksicht aufs Anheften: Das Widget
      // soll zeigen, woran man gerade ist.
      .orderBy(desc(notes.updatedAt))
      .limit(parsed.data.anzahl)
    return reply.send({ notizen: rows.map((row) => alsWidgetNotiz(row)) })
  })

  fastify.post('/api/widget/notizen', { preHandler: requireWidget }, async (request, reply) => {
    const user = request.widgetUser
    if (!user) return reply.status(401).send(unauthorized())
    const parsed = neueNotizSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    const { titel, text, geteilt } = parsed.data
    if (titel === '' && text.trim() === '') {
      return reply.status(400).send(
        apiError(API_ERROR_CODES.validationFailed, 'Die Notiz ist leer.', {
          text: 'Bitte etwas eingeben',
        }),
      )
    }

    const id = parsed.data.id ?? randomUUID()
    const inserted = await db
      .insert(notes)
      .values({
        id,
        title: titel,
        body: text,
        bodyRich: null,
        kind: 'text',
        bereich: 'manager',
        sortOrder: await topSortOrder('manager'),
        shared: geteilt,
        searchText: searchTextFor('text', titel, text),
        createdBy: user.id,
        updatedBy: user.id,
      })
      // Wiederholt mit derselben Kennung: Die Notiz steht schon da.
      .onConflictDoNothing()
      .returning()
    const row = inserted[0]
    if (!row) return reply.send({ notiz: { id } })
    return reply.status(201).send({ notiz: alsWidgetNotiz(row) })
  })

  // Der KI Assistent: Auftrag und Dateien abgeben, mehr nicht.

  fastify.post('/api/widget/ki/auftraege', { preHandler: requireWidget }, async (request, reply) => {
    const user = request.widgetUser
    if (!user) return reply.status(401).send(unauthorized())
    const parsed = kiAuftragSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))
    return reply.status(201).send({ id: abzuholen.hinterlege(user.id, parsed.data) })
  })

  /** Sie wartet im Gespräch der Person und geht mit der nächsten Frage mit. */
  fastify.post('/api/widget/ki/dateien', { preHandler: requireWidget }, async (request, reply) => {
    const user = request.widgetUser
    if (!user) return reply.status(401).send(unauthorized())
    return empfangeDatei(request, reply, { userId: user.id, bereich: 'manager' })
  })
}

export default widgetRoutes
