import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import {
  abschlussInputSchema,
  angestellteInputSchema,
  API_ERROR_CODES,
  arbeitgeberSchema,
  arbeitsvertragDokument,
  bezahltInputSchema,
  DEFAULT_BEREICH,
  einsatzInputSchema,
  jahresabrechnungDokument,
  jahresabrechnungInputSchema,
  jahrInputSchema,
  lohnabrechnungDokument,
  monatsEnde,
  monatsSchluessel,
  monthName,
  personKopf,
  PUTZHILFE_KATEGORIE,
  saetzeFuerJahr,
  saetzeSchema,
  werteJahrAus,
  type Abschluss,
  type Angestellte,
  type AngestellteInput,
  type Arbeitgeber,
  type Dokument,
  type DocumentStatus,
  type Einsatz,
  type EinsatzArt,
  type Lohnsatz,
  type Monatsabrechnung,
  type PersonKopf,
  type PutzhilfeAblage,
  type PutzhilfeDaten,
} from '@manager/shared'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { z } from 'zod'

import { db } from '../db/index.js'
import {
  categories,
  documents,
  putzhilfeAbschluesse,
  putzhilfeAngestellte,
  putzhilfeArbeitgeber,
  putzhilfeEinsaetze,
  putzhilfeJahre,
  putzhilfeSaetze,
  type PutzhilfeAbschlussRow,
  type PutzhilfeAngestellteRow,
  type PutzhilfeEinsatzRow,
} from '../db/schema.js'
import { DEFAULT_SORT_ORDER, findCategoryByName } from '../lib/categories.js'
import { intakeDocument } from '../lib/document-intake.js'
import { apiError, notFound, unauthorized, validationError } from '../lib/errors.js'
import { dokumentAlsPdf } from '../lib/pdf-dokument.js'
import { discardUpload, storeTemporarily } from '../lib/storage.js'

/** Die eine Zeile der Arbeitgeberin. */
const ARBEITGEBER_ID = 'haushalt'

const idParamSchema = z.object({ id: z.string().min(1).max(60) })
const yearParamSchema = z.object({ year: z.coerce.number().int().min(2000).max(2100) })

/**
 * Das heutige Datum in der Schweiz. Der Server läuft in UTC – kurz nach
 * Mitternacht wäre dort noch gestern, und eine Abrechnung trüge das falsche
 * Datum.
 */
function heute(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' }).format(new Date())
}

// ------------------------------------------------------------ Zeile ↔ Objekt

function jsonOder<T>(text: string, ersatz: T): T {
  try {
    return JSON.parse(text) as T
  } catch {
    return ersatz
  }
}

function toAngestellte(row: PutzhilfeAngestellteRow): Angestellte {
  return {
    id: row.id,
    vorname: row.vorname,
    nachname: row.nachname,
    strasse: row.strasse,
    plzOrt: row.plzOrt,
    geburtsdatum: row.geburtsdatum,
    ahvNummer: row.ahvNummer,
    nationalitaet: row.nationalitaet,
    ausweis: row.ausweis as Angestellte['ausweis'],
    ausweisGueltigBis: row.ausweisGueltigBis,
    bewilligungGemeldetAm: row.bewilligungGemeldetAm,
    iban: row.iban,
    telefon: row.telefon,
    email: row.email,
    eintritt: row.eintritt,
    austritt: row.austritt,
    ferienWochen: row.ferienWochen,
    nbuPflichtig: row.nbuPflichtig,
    lohnsaetze: jsonOder<Lohnsatz[]>(row.lohnsaetze, []),
    taetigkeit: row.taetigkeit,
    pensum: row.pensum,
    einsatzzeiten: row.einsatzzeiten,
    probezeitMonate: row.probezeitMonate,
    notiz: row.notiz,
    vertragDocumentId: row.vertragDocumentId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function angestellteColumns(input: AngestellteInput) {
  return {
    ...input,
    // Gespeichert wird die blosse Nummer – wie sie geschrieben wurde, ist egal.
    ahvNummer: input.ahvNummer.replace(/\D/g, ''),
    iban: input.iban.replace(/\s/g, '').toUpperCase(),
    lohnsaetze: JSON.stringify(
      [...input.lohnsaetze].sort((a, b) => a.gueltigAb.localeCompare(b.gueltigAb)),
    ),
  }
}

function toEinsatz(row: PutzhilfeEinsatzRow): Einsatz {
  return {
    id: row.id,
    angestellteId: row.angestellteId,
    datum: row.datum,
    minuten: row.minuten,
    art: row.art as EinsatzArt,
    spesenCents: row.spesenCents,
    notiz: row.notiz,
    createdAt: row.createdAt,
  }
}

function toAbschluss(row: PutzhilfeAbschlussRow): Abschluss {
  return {
    id: row.id,
    angestellteId: row.angestellteId,
    year: row.year,
    month: row.month,
    abrechnung: jsonOder<Monatsabrechnung>(row.abrechnung, {} as Monatsabrechnung),
    arbeitgeber: jsonOder<Arbeitgeber>(row.arbeitgeber, {} as Arbeitgeber),
    person: jsonOder<PersonKopf>(row.person, {} as PersonKopf),
    abgeschlossenAm: row.createdAt,
    bezahltAm: row.bezahltAm,
    documentId: row.documentId,
  }
}

async function loadDaten(): Promise<PutzhilfeDaten> {
  const [arbeitgeber] = await db
    .select()
    .from(putzhilfeArbeitgeber)
    .where(eq(putzhilfeArbeitgeber.id, ARBEITGEBER_ID))
    .limit(1)
  const angestellte = await db
    .select()
    .from(putzhilfeAngestellte)
    .orderBy(asc(putzhilfeAngestellte.eintritt), asc(putzhilfeAngestellte.nachname))
  const einsaetze = await db
    .select()
    .from(putzhilfeEinsaetze)
    .orderBy(asc(putzhilfeEinsaetze.datum), asc(putzhilfeEinsaetze.createdAt))
  const abschluesse = await db
    .select()
    .from(putzhilfeAbschluesse)
    .orderBy(asc(putzhilfeAbschluesse.year), asc(putzhilfeAbschluesse.month))
  const saetze = await db.select().from(putzhilfeSaetze).orderBy(asc(putzhilfeSaetze.year))
  const jahre = await db.select().from(putzhilfeJahre).orderBy(asc(putzhilfeJahre.year))

  return {
    arbeitgeber: arbeitgeber
      ? {
          name: arbeitgeber.name,
          strasse: arbeitgeber.strasse,
          plzOrt: arbeitgeber.plzOrt,
          telefon: arbeitgeber.telefon,
          email: arbeitgeber.email,
          abrechnungsnummer: arbeitgeber.abrechnungsnummer,
        }
      : null,
    angestellte: angestellte.map(toAngestellte),
    einsaetze: einsaetze.map(toEinsatz),
    abschluesse: abschluesse.map(toAbschluss),
    saetze: saetze.map(({ updatedBy: _u, updatedAt: _a, ...satz }) => satz),
    jahre: jahre.map(({ updatedBy: _u, updatedAt: _a, ...jahr }) => jahr),
  }
}

async function ladePerson(id: string): Promise<Angestellte | null> {
  const [row] = await db
    .select()
    .from(putzhilfeAngestellte)
    .where(eq(putzhilfeAngestellte.id, id))
    .limit(1)
  return row ? toAngestellte(row) : null
}

/** Ob der Monat eines Einsatzes schon abgeschlossen ist – dann bleibt er, wie er ist. */
async function monatAbgeschlossen(angestellteId: string, datum: string): Promise<boolean> {
  const [row] = await db
    .select({ id: putzhilfeAbschluesse.id })
    .from(putzhilfeAbschluesse)
    .where(
      and(
        eq(putzhilfeAbschluesse.angestellteId, angestellteId),
        eq(putzhilfeAbschluesse.year, Number(datum.slice(0, 4))),
        eq(putzhilfeAbschluesse.month, Number(datum.slice(5, 7))),
      ),
    )
    .limit(1)
  return Boolean(row)
}

function monatGesperrt(reply: FastifyReply, datum: string) {
  const monat = `${monthName(Number(datum.slice(5, 7)))} ${datum.slice(0, 4)}`
  return reply
    .status(409)
    .send(
      apiError(
        'month_closed',
        `${monat} ist abgeschlossen. Um etwas zu ändern, den Monat zuerst wieder öffnen.`,
      ),
    )
}

// ------------------------------------------------------------------ Ablage

/**
 * Die Kategorie „Putzhilfe" in der Ablage – beim ersten Dokument angelegt.
 * Wer sie umbenennt oder löscht, bekommt beim nächsten Mal wieder eine.
 */
async function putzhilfeKategorie(): Promise<string> {
  const vorhanden = await findCategoryByName(DEFAULT_BEREICH, PUTZHILFE_KATEGORIE, null)
  if (vorhanden) return vorhanden.id
  const id = randomUUID()
  await db.insert(categories).values({
    id,
    name: PUTZHILFE_KATEGORIE,
    icon: 'folder',
    sortOrder: DEFAULT_SORT_ORDER,
    bereich: DEFAULT_BEREICH,
    parentId: null,
  })
  return id
}

interface Ablage {
  dokument: Dokument
  datum: string
  docDate: string
  status: DocumentStatus
  vendor: string
  amountCents: number | null
  userId: string
}

/**
 * Setzt das Dokument als PDF und legt es in die Dokumente, beschriftet und
 * in der Kategorie „Putzhilfe".
 *
 * Dasselbe Dokument ergibt dieselbe Datei (siehe pdf-dokument.ts). Liegt sie
 * schon in der Ablage, wird sie verknüpft statt ein zweites Mal abgelegt –
 * wer den Vertrag zweimal erzeugt, ohne etwas zu ändern, hat ihn einmal.
 */
async function ablegen(ablage: Ablage): Promise<{ documentId: string; bereitsAbgelegt: boolean }> {
  const bytes = await dokumentAlsPdf(ablage.dokument, new Date(`${ablage.datum}T12:00:00Z`))
  const documentId = randomUUID()
  const stored = await storeTemporarily(
    DEFAULT_BEREICH,
    Readable.from([Buffer.from(bytes)]),
    documentId,
  )

  const [gleiche] = await db
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.sha256, stored.sha256),
        eq(documents.bereich, DEFAULT_BEREICH),
        isNull(documents.deletedAt),
      ),
    )
    .limit(1)
  if (gleiche) {
    await discardUpload(stored.tempPath)
    return { documentId: gleiche.id, bereitsAbgelegt: true }
  }

  const titel = ablage.dokument.titel
  const row = await intakeDocument({
    bereich: DEFAULT_BEREICH,
    documentId,
    stored,
    mimeType: 'application/pdf',
    filename: `${titel}.pdf`,
    title: titel,
    docDate: ablage.docDate,
    categoryId: await putzhilfeKategorie(),
    assignedTo: null,
    status: ablage.status,
    userId: ablage.userId,
    vendor: ablage.vendor,
    amountCents: ablage.amountCents,
    activity: `„${titel}" über den Bereich Putzhilfe abgelegt`,
  })
  return { documentId: row.id, bereitsAbgelegt: false }
}

function ohneArbeitgeber(reply: FastifyReply) {
  return reply
    .status(409)
    .send(
      apiError(
        API_ERROR_CODES.validationFailed,
        'Zuerst die Angaben zur Arbeitgeberin erfassen – sie stehen auf jedem Dokument.',
      ),
    )
}

// ------------------------------------------------------------------- Routen

const putzhilfeRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('onRequest', fastify.requireAuth)

  fastify.get('/api/putzhilfe', async (_request, reply) => {
    return reply.send(await loadDaten())
  })

  fastify.put('/api/putzhilfe/arbeitgeber', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const parsed = arbeitgeberSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    const werte = { ...parsed.data, updatedBy: user.id, updatedAt: new Date().toISOString() }
    await db
      .insert(putzhilfeArbeitgeber)
      .values({ id: ARBEITGEBER_ID, ...werte })
      .onConflictDoUpdate({ target: putzhilfeArbeitgeber.id, set: werte })
    return reply.send(await loadDaten())
  })

  // ---------------------------------------------------------- Angestellte

  fastify.post('/api/putzhilfe/angestellte', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const parsed = angestellteInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    await db.insert(putzhilfeAngestellte).values({
      id: randomUUID(),
      ...angestellteColumns(parsed.data),
      createdBy: user.id,
    })
    return reply.status(201).send(await loadDaten())
  })

  fastify.put('/api/putzhilfe/angestellte/:id', async (request, reply) => {
    const params = idParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const parsed = angestellteInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    const geaendert = await db
      .update(putzhilfeAngestellte)
      .set({ ...angestellteColumns(parsed.data), updatedAt: new Date().toISOString() })
      .where(eq(putzhilfeAngestellte.id, params.data.id))
      .returning({ id: putzhilfeAngestellte.id })

    if (geaendert.length === 0) return reply.status(404).send(notFound('Person nicht gefunden.'))
    return reply.send(await loadDaten())
  })

  /**
   * Nur solange kein Monat abgeschlossen ist – etwa wenn jemand doppelt
   * erfasst wurde. Wer abgerechnet ist, bekommt ein Austrittsdatum.
   */
  fastify.delete('/api/putzhilfe/angestellte/:id', async (request, reply) => {
    const params = idParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const [abgerechnet] = await db
      .select({ id: putzhilfeAbschluesse.id })
      .from(putzhilfeAbschluesse)
      .where(eq(putzhilfeAbschluesse.angestellteId, params.data.id))
      .limit(1)
    if (abgerechnet) {
      return reply
        .status(409)
        .send(
          apiError(
            'has_payroll',
            'Für diese Person gibt es abgeschlossene Monate. Statt sie zu löschen, ein Austrittsdatum eintragen.',
          ),
        )
    }

    const geloescht = await db
      .delete(putzhilfeAngestellte)
      .where(eq(putzhilfeAngestellte.id, params.data.id))
      .returning({ id: putzhilfeAngestellte.id })
    if (geloescht.length === 0) return reply.status(404).send(notFound('Person nicht gefunden.'))
    return reply.send(await loadDaten())
  })

  /** Den Arbeitsvertrag setzen und ablegen – „pendent", bis er unterschrieben ist. */
  fastify.post('/api/putzhilfe/angestellte/:id/vertrag', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const params = idParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const person = await ladePerson(params.data.id)
    if (!person) return reply.status(404).send(notFound('Person nicht gefunden.'))

    const daten = await loadDaten()
    if (!daten.arbeitgeber) return ohneArbeitgeber(reply)

    const datum = heute()
    const year = Number((datum > person.eintritt ? datum : person.eintritt).slice(0, 4))
    const dokument = arbeitsvertragDokument({
      arbeitgeber: daten.arbeitgeber,
      person,
      saetze: saetzeFuerJahr(year, daten.saetze),
      datum,
    })
    const { documentId, bereitsAbgelegt } = await ablegen({
      dokument,
      datum,
      docDate: datum,
      status: 'pendent',
      vendor: daten.arbeitgeber.name,
      amountCents: null,
      userId: user.id,
    })

    await db
      .update(putzhilfeAngestellte)
      .set({ vertragDocumentId: documentId })
      .where(eq(putzhilfeAngestellte.id, person.id))

    const antwort: PutzhilfeAblage = { daten: await loadDaten(), documentId, bereitsAbgelegt }
    return reply.status(201).send(antwort)
  })

  // ---------------------------------------------------------------- Sätze

  fastify.put('/api/putzhilfe/saetze/:year', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const params = yearParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const parsed = saetzeSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    const werte = { ...parsed.data, updatedBy: user.id, updatedAt: new Date().toISOString() }
    await db
      .insert(putzhilfeSaetze)
      .values({ year: params.data.year, ...werte })
      .onConflictDoUpdate({ target: putzhilfeSaetze.year, set: werte })
    return reply.send(await loadDaten())
  })

  /** Zurück zu den Sätzen des Merkblatts bzw. denen des Vorjahrs. */
  fastify.delete('/api/putzhilfe/saetze/:year', async (request, reply) => {
    const params = yearParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    await db.delete(putzhilfeSaetze).where(eq(putzhilfeSaetze.year, params.data.year))
    return reply.send(await loadDaten())
  })

  // ------------------------------------------------------------- Einsätze

  fastify.post('/api/putzhilfe/einsaetze', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const parsed = einsatzInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    if (!(await ladePerson(parsed.data.angestellteId))) {
      return reply.status(404).send(notFound('Person nicht gefunden.'))
    }
    if (await monatAbgeschlossen(parsed.data.angestellteId, parsed.data.datum)) {
      return monatGesperrt(reply, parsed.data.datum)
    }

    await db.insert(putzhilfeEinsaetze).values({
      id: randomUUID(),
      ...parsed.data,
      createdBy: user.id,
    })
    return reply.status(201).send(await loadDaten())
  })

  fastify.put('/api/putzhilfe/einsaetze/:id', async (request, reply) => {
    const params = idParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const parsed = einsatzInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    const [bisher] = await db
      .select()
      .from(putzhilfeEinsaetze)
      .where(eq(putzhilfeEinsaetze.id, params.data.id))
      .limit(1)
    if (!bisher) return reply.status(404).send(notFound('Einsatz nicht gefunden.'))

    // Weder aus einem abgeschlossenen Monat heraus noch in einen hinein.
    if (await monatAbgeschlossen(bisher.angestellteId, bisher.datum)) {
      return monatGesperrt(reply, bisher.datum)
    }
    if (await monatAbgeschlossen(parsed.data.angestellteId, parsed.data.datum)) {
      return monatGesperrt(reply, parsed.data.datum)
    }
    if (!(await ladePerson(parsed.data.angestellteId))) {
      return reply.status(404).send(notFound('Person nicht gefunden.'))
    }

    await db
      .update(putzhilfeEinsaetze)
      .set({ ...parsed.data, updatedAt: new Date().toISOString() })
      .where(eq(putzhilfeEinsaetze.id, params.data.id))
    return reply.send(await loadDaten())
  })

  fastify.delete('/api/putzhilfe/einsaetze/:id', async (request, reply) => {
    const params = idParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const [bisher] = await db
      .select()
      .from(putzhilfeEinsaetze)
      .where(eq(putzhilfeEinsaetze.id, params.data.id))
      .limit(1)
    if (!bisher) return reply.status(404).send(notFound('Einsatz nicht gefunden.'))
    if (await monatAbgeschlossen(bisher.angestellteId, bisher.datum)) {
      return monatGesperrt(reply, bisher.datum)
    }

    await db.delete(putzhilfeEinsaetze).where(eq(putzhilfeEinsaetze.id, params.data.id))
    return reply.send(await loadDaten())
  })

  // ------------------------------------------------------- Monatsabschluss

  /**
   * Einen Monat abschliessen: Die Abrechnung wird festgehalten, als PDF
   * gesetzt und in die Dokumente gelegt – erledigt, in „Putzhilfe", mit dem
   * Auszahlungsbetrag.
   */
  fastify.post('/api/putzhilfe/abschluesse', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const parsed = abschlussInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))
    const { angestellteId, year, month } = parsed.data

    const person = await ladePerson(angestellteId)
    if (!person) return reply.status(404).send(notFound('Person nicht gefunden.'))

    const daten = await loadDaten()
    if (!daten.arbeitgeber) return ohneArbeitgeber(reply)

    if (daten.abschluesse.some((a) => a.angestellteId === angestellteId && a.year === year && a.month === month)) {
      return reply
        .status(409)
        .send(apiError('duplicate', `${monthName(month)} ${year} ist bereits abgeschlossen.`))
    }

    // Über die Jahresauswertung, nicht den Monat allein: Der Satz der
    // Verwaltungskosten hängt an der Jahressumme.
    const auswertung = werteJahrAus({
      year,
      person,
      einsaetze: daten.einsaetze,
      abschluesse: daten.abschluesse,
      saetze: daten.saetze,
    })
    const abrechnung = auswertung.monate[month - 1]?.abrechnung
    if (!abrechnung) {
      return reply
        .status(409)
        .send(
          apiError(
            API_ERROR_CODES.validationFailed,
            `Für ${monthName(month)} ${year} sind keine Einsätze erfasst.`,
          ),
        )
    }

    const kopf = personKopf(person)
    const datum = heute()
    const dokument = lohnabrechnungDokument({
      abrechnung,
      arbeitgeber: daten.arbeitgeber,
      person: kopf,
      datum,
    })
    const { documentId } = await ablegen({
      dokument,
      datum,
      docDate: monatsEnde(year, month),
      status: 'erledigt',
      vendor: daten.arbeitgeber.name,
      amountCents: abrechnung.auszahlungCents,
      userId: user.id,
    })

    try {
      await db.insert(putzhilfeAbschluesse).values({
        id: randomUUID(),
        angestellteId,
        year,
        month,
        abrechnung: JSON.stringify(abrechnung),
        arbeitgeber: JSON.stringify(daten.arbeitgeber),
        person: JSON.stringify(kopf),
        auszahlungCents: abrechnung.auszahlungCents,
        documentId,
        createdBy: user.id,
      })
    } catch (error) {
      // Zwei gleichzeitige Klicks: Der zweite scheitert am eindeutigen Index.
      request.log.warn({ err: error, monat: monatsSchluessel(year, month) }, 'Abschluss doppelt')
      return reply
        .status(409)
        .send(apiError('duplicate', `${monthName(month)} ${year} ist bereits abgeschlossen.`))
    }

    const antwort: PutzhilfeAblage = { daten: await loadDaten(), documentId, bereitsAbgelegt: false }
    return reply.status(201).send(antwort)
  })

  /**
   * Einen Monat wieder öffnen, um etwas zu korrigieren. Das abgelegte PDF
   * bleibt in den Dokumenten – es war ja schon ausgehändigt.
   */
  fastify.delete('/api/putzhilfe/abschluesse/:id', async (request, reply) => {
    const params = idParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const geloescht = await db
      .delete(putzhilfeAbschluesse)
      .where(eq(putzhilfeAbschluesse.id, params.data.id))
      .returning({ id: putzhilfeAbschluesse.id })
    if (geloescht.length === 0) return reply.status(404).send(notFound('Abschluss nicht gefunden.'))
    return reply.send(await loadDaten())
  })

  fastify.put('/api/putzhilfe/abschluesse/:id/bezahlt', async (request, reply) => {
    const params = idParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const parsed = bezahltInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    const geaendert = await db
      .update(putzhilfeAbschluesse)
      .set({ bezahltAm: parsed.data.bezahltAm })
      .where(eq(putzhilfeAbschluesse.id, params.data.id))
      .returning({ id: putzhilfeAbschluesse.id })
    if (geaendert.length === 0) return reply.status(404).send(notFound('Abschluss nicht gefunden.'))
    return reply.send(await loadDaten())
  })

  // ------------------------------------------------------------------ Jahr

  fastify.put('/api/putzhilfe/jahre/:year', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const params = yearParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const parsed = jahrInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    const werte = { ...parsed.data, updatedBy: user.id, updatedAt: new Date().toISOString() }
    await db
      .insert(putzhilfeJahre)
      .values({ year: params.data.year, ...werte })
      .onConflictDoUpdate({ target: putzhilfeJahre.year, set: werte })
    return reply.send(await loadDaten())
  })

  /** Die Jahresabrechnung setzen und ablegen – Grundlage für Lohnmeldung und Lohnausweis. */
  fastify.post('/api/putzhilfe/jahre/:year/abrechnung', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const params = yearParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const parsed = jahresabrechnungInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    const person = await ladePerson(parsed.data.angestellteId)
    if (!person) return reply.status(404).send(notFound('Person nicht gefunden.'))

    const daten = await loadDaten()
    if (!daten.arbeitgeber) return ohneArbeitgeber(reply)

    const { year } = params.data
    const auswertung = werteJahrAus({
      year,
      person,
      einsaetze: daten.einsaetze,
      abschluesse: daten.abschluesse,
      saetze: daten.saetze,
    })
    if (auswertung.summe.minuten === 0) {
      return reply
        .status(409)
        .send(apiError(API_ERROR_CODES.validationFailed, `Für ${year} sind keine Einsätze erfasst.`))
    }

    const kopf = personKopf(person)
    const datum = heute()
    const dokument = jahresabrechnungDokument({
      auswertung,
      arbeitgeber: daten.arbeitgeber,
      person: kopf,
      datum,
    })
    const { documentId, bereitsAbgelegt } = await ablegen({
      dokument,
      datum,
      // Am Jahresende einsortiert, auch wenn sie erst im Januar entsteht.
      docDate: `${year}-12-31`,
      status: 'erledigt',
      vendor: daten.arbeitgeber.name,
      amountCents: auswertung.summe.bruttoCents,
      userId: user.id,
    })

    await db
      .insert(putzhilfeJahre)
      .values({ year, documentId, updatedBy: user.id })
      .onConflictDoUpdate({
        target: putzhilfeJahre.year,
        set: { documentId, updatedBy: user.id, updatedAt: new Date().toISOString() },
      })

    const antwort: PutzhilfeAblage = { daten: await loadDaten(), documentId, bereitsAbgelegt }
    return reply.status(201).send(antwort)
  })
}

export default putzhilfeRoutes
