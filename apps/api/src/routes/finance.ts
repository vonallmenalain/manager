import { randomUUID } from 'node:crypto'

import {
  computeHealthInsuranceYears,
  computePayment,
  computePillar3aYears,
  computeTaxYears,
  computeYear,
  createPaymentSchema,
  DONATION_LABELS,
  formatAmount,
  monthListLabel,
  monthName,
  normalizeMonths,
  saveHealthInsuranceSchema,
  saveMonthSchema,
  savePillar3aSchema,
  saveTaxesSchema,
  sumDonations,
  type Donation,
  type HealthInsuranceCredit,
  type HealthInsuranceEntry,
  type IncomeEntry,
  type Pillar3aCredit,
  type Pillar3aEntry,
  type TaxCredit,
  type TaxEntry,
} from '@manager/shared'
import { and, asc, desc, eq } from 'drizzle-orm'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'

import { db } from '../db/index.js'
import {
  donationHealthInsuranceCredits,
  donationPillar3aCredits,
  donations,
  donationTaxCredits,
  healthInsuranceEntries,
  incomeEntries,
  pillar3aEntries,
  taxEntries,
  type DonationRow,
  type HealthInsuranceEntryRow,
  type IncomeEntryRow,
  type Pillar3aEntryRow,
  type TaxEntryRow,
} from '../db/schema.js'
import { notFound, unauthorized, validationError } from '../lib/errors.js'
import { legacySettingsSchema, legacyTaxEntries, taxYearsOfPayment } from '../lib/finance-compat.js'

/** Nur Jahre, die ein Haushalt realistisch erfasst. */
const yearParamSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
})

const monthParamSchema = yearParamSchema.extend({
  month: z.coerce.number().int().min(1).max(12),
})

function toIncome(row: IncomeEntryRow): IncomeEntry {
  return {
    id: row.id,
    year: row.year,
    month: row.month,
    userId: row.userId,
    label: row.label,
    amountCents: row.amountCents,
  }
}

function toTaxEntry(row: TaxEntryRow): TaxEntry {
  return { id: row.id, year: row.year, label: row.label, amountCents: row.amountCents }
}

function toHealthInsuranceEntry(row: HealthInsuranceEntryRow): HealthInsuranceEntry {
  return { id: row.id, year: row.year, label: row.label, amountCents: row.amountCents }
}

function toPillar3aEntry(row: Pillar3aEntryRow): Pillar3aEntry {
  return { id: row.id, year: row.year, label: row.label, amountCents: row.amountCents }
}

function toDonation(
  row: DonationRow,
  taxCredits: TaxCredit[],
  healthInsuranceCredits: HealthInsuranceCredit[],
  pillar3aCredits: Pillar3aCredit[],
): Donation {
  return {
    id: row.id,
    year: row.year,
    kind: row.kind as Donation['kind'],
    amountCents: row.amountCents,
    paidOn: row.paidOn,
    coversMonths: parseMonths(row.coversMonths),
    taxAppliedCents: row.taxAppliedCents,
    taxCredits,
    healthInsuranceAppliedCents: row.healthInsuranceAppliedCents,
    healthInsuranceCredits,
    pillar3aAppliedCents: row.pillar3aAppliedCents,
    pillar3aCredits,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  }
}

/** '3,4,5' → [3, 4, 5]. Leer und Unlesbares ergeben eine leere Liste. */
function parseMonths(raw: string): number[] {
  return normalizeMonths(raw.split(',').map((part) => Number(part.trim())))
}

async function loadYear(year: number) {
  const [
    entryRows,
    donationRows,
    taxRows,
    creditRows,
    insuranceRows,
    insuranceCreditRows,
    pillarRows,
    pillarCreditRows,
  ] = await Promise.all([
    db
      .select()
      .from(incomeEntries)
      .where(eq(incomeEntries.year, year))
      .orderBy(asc(incomeEntries.month), asc(incomeEntries.createdAt)),
    db
      .select()
      .from(donations)
      .where(eq(donations.year, year))
      .orderBy(desc(donations.paidOn), desc(donations.createdAt)),
    // Die Steuern und Verrechnungen aller Jahre, nicht nur dieses einen: Eine
    // Zahlung darf verrechnen, was in einem anderen Jahr an Steuern anfiel,
    // und muss dafür sehen, was dort noch offen ist. Es sind eine Handvoll
    // Zeilen je Jahr.
    db.select().from(taxEntries).orderBy(asc(taxEntries.year), asc(taxEntries.position)),
    db.select().from(donationTaxCredits).orderBy(asc(donationTaxCredits.taxYear)),
    // Dasselbe für die Krankenkasse: Auch ihr Guthaben gehört dem Jahr, in
    // dem die Kosten anfielen, und nicht dem Jahr der Zahlung.
    db
      .select()
      .from(healthInsuranceEntries)
      .orderBy(asc(healthInsuranceEntries.year), asc(healthInsuranceEntries.position)),
    db
      .select()
      .from(donationHealthInsuranceCredits)
      .orderBy(asc(donationHealthInsuranceCredits.year)),
    // Und für die Säule 3a: Das Guthaben gehört dem Jahr der Einzahlung.
    db
      .select()
      .from(pillar3aEntries)
      .orderBy(asc(pillar3aEntries.year), asc(pillar3aEntries.position)),
    db.select().from(donationPillar3aCredits).orderBy(asc(donationPillar3aCredits.year)),
  ])

  const creditsOf = (donationId: string): TaxCredit[] =>
    creditRows
      .filter((credit) => credit.donationId === donationId)
      .map((credit) => ({ taxYear: credit.taxYear, amountCents: credit.amountCents }))

  const healthInsuranceCreditsOf = (donationId: string): HealthInsuranceCredit[] =>
    insuranceCreditRows
      .filter((credit) => credit.donationId === donationId)
      .map((credit) => ({ year: credit.year, amountCents: credit.amountCents }))

  const pillar3aCreditsOf = (donationId: string): Pillar3aCredit[] =>
    pillarCreditRows
      .filter((credit) => credit.donationId === donationId)
      .map((credit) => ({ year: credit.year, amountCents: credit.amountCents }))

  const entries = entryRows.map(toIncome)
  const paid = donationRows.map((row) =>
    toDonation(row, creditsOf(row.id), healthInsuranceCreditsOf(row.id), pillar3aCreditsOf(row.id)),
  )
  const taxYears = computeTaxYears(taxRows, creditRows)
  const tax = taxYears.find((candidate) => candidate.year === year)
  const healthInsuranceYears = computeHealthInsuranceYears(insuranceRows, insuranceCreditRows)
  const healthInsurance = healthInsuranceYears.find((candidate) => candidate.year === year)
  const pillar3aYears = computePillar3aYears(pillarRows, pillarCreditRows)
  const pillar3a = pillar3aYears.find((candidate) => candidate.year === year)

  return {
    year,
    entries,
    donations: paid,
    /** Die Steuern dieses Jahres, in ihrer Reihenfolge – für das Fenster „Steuern". */
    taxEntries: taxRows.filter((row) => row.year === year).map(toTaxEntry),
    /** Alle Steuerjahre mit dem, was dort offen ist – für die Zahlung. */
    taxYears,
    /** Die Krankenkasse dieses Jahres in ihrer Reihenfolge – für ihr Fenster. */
    healthInsuranceEntries: insuranceRows
      .filter((row) => row.year === year)
      .map(toHealthInsuranceEntry),
    /** Alle Jahre der Krankenkasse mit dem, was dort offen ist – für die Zahlung. */
    healthInsuranceYears,
    /** Die Säule 3a dieses Jahres in ihrer Reihenfolge – für ihr Fenster. */
    pillar3aEntries: pillarRows.filter((row) => row.year === year).map(toPillar3aEntry),
    /** Alle Jahre der Säule 3a mit dem, was dort offen ist – für die Zahlung. */
    pillar3aYears,
    figures: computeYear(entries, paid, tax, healthInsurance, pillar3a),
    // Für Apps von vor den Steuerjahren, siehe finance-compat.ts.
    settings: { taxCents: tax?.taxCents ?? 0 },
  }
}

type YearEntryTable = typeof taxEntries | typeof healthInsuranceEntries | typeof pillar3aEntries

/**
 * Ersetzt die Beträge eines Abzugs – Steuern, Krankenkasse oder Säule 3a – für
 * ein Jahr. In einer Transaktion: Ein Jahr, dem zwischen Löschen und Schreiben
 * die Beträge abhandenkämen, gäbe jeder späteren Zahlung ein falsches Guthaben.
 */
function replaceYearEntries(
  table: YearEntryTable,
  year: number,
  entries: readonly { label: string; amountCents: number }[],
  userId: string,
): void {
  // better-sqlite3 arbeitet synchron; siehe die Monatsroute weiter unten.
  db.transaction((tx) => {
    tx.delete(table).where(eq(table.year, year)).run()

    if (entries.length > 0) {
      tx.insert(table)
        .values(
          entries.map((entry, position) => ({
            id: randomUUID(),
            year,
            label: entry.label,
            amountCents: entry.amountCents,
            position,
            updatedBy: userId,
          })),
        )
        .run()
    }
  })
}

const financeRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('onRequest', fastify.requireAuth)

  fastify.get('/api/finanzen/:year', async (request, reply) => {
    const params = yearParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    return reply.send(await loadYear(params.data.year))
  })

  /**
   * Die Steuern eines Jahres, als Ganzes gespeichert: Was nicht mitkommt, ist
   * gelöscht. Was davon schon verrechnet ist, bleibt verrechnet – die
   * Zahlungen sind geschehen, auch wenn ein Betrag nachträglich sinkt.
   */
  fastify.put('/api/finanzen/:year/steuern', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const params = yearParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const parsed = saveTaxesSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    replaceYearEntries(taxEntries, params.data.year, parsed.data.entries, user.id)
    return reply.send(await loadYear(params.data.year))
  })

  /**
   * Die Krankenkasse eines Jahres, gespeichert wie die Steuern: als Ganzes.
   * Was davon schon verrechnet ist, bleibt verrechnet.
   */
  fastify.put('/api/finanzen/:year/krankenkasse', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const params = yearParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const parsed = saveHealthInsuranceSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    replaceYearEntries(healthInsuranceEntries, params.data.year, parsed.data.entries, user.id)
    return reply.send(await loadYear(params.data.year))
  })

  /**
   * Die Einzahlungen in die Säule 3a eines Jahres, gespeichert wie die
   * Steuern: als Ganzes. Was davon schon verrechnet ist, bleibt verrechnet.
   */
  fastify.put('/api/finanzen/:year/saeule-3a', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const params = yearParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const parsed = savePillar3aSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    replaceYearEntries(pillar3aEntries, params.data.year, parsed.data.entries, user.id)
    return reply.send(await loadYear(params.data.year))
  })

  /** Hier speichert eine alte App ihren einen Steuerbetrag, siehe finance-compat.ts. */
  fastify.put('/api/finanzen/:year/einstellungen', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const params = yearParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const parsed = legacySettingsSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    const { year } = params.data
    const existing = await db
      .select()
      .from(taxEntries)
      .where(eq(taxEntries.year, year))
      .orderBy(asc(taxEntries.position))

    const next = legacyTaxEntries(existing, parsed.data.taxCents)
    if (next === 'mehrdeutig') {
      request.log.warn(
        { year, taxCents: parsed.data.taxCents },
        'Alte App wollte Steuern aus mehreren Beträgen als eine Summe speichern – nicht übernommen',
      )
    } else if (next !== 'unverändert') {
      replaceYearEntries(taxEntries, year, next, user.id)
    }

    return reply.send(await loadYear(year))
  })

  /**
   * Ein Monat wird als Ganzes gespeichert: Was nicht mitkommt, ist gelöscht.
   * Beträge von 0 bleiben bewusst erhalten – „diesen Monat kein Lohn" ist eine
   * Angabe und muss den Steueranteil mittragen.
   */
  fastify.put('/api/finanzen/:year/monat/:month', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const params = monthParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const parsed = saveMonthSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    const { year, month } = params.data

    // better-sqlite3 arbeitet synchron; die Transaktion darf deshalb kein
    // Promise zurückgeben. Darum .run() statt await – ein await hier bricht
    // zur Laufzeit ab, nicht beim Übersetzen.
    db.transaction((tx) => {
      tx.delete(incomeEntries)
        .where(and(eq(incomeEntries.year, year), eq(incomeEntries.month, month)))
        .run()

      if (parsed.data.entries.length > 0) {
        tx.insert(incomeEntries)
          .values(
            parsed.data.entries.map((entry) => ({
              id: randomUUID(),
              year,
              month,
              userId: entry.userId,
              label: entry.label,
              amountCents: entry.amountCents,
              createdBy: user.id,
            })),
          )
          .run()
      }
    })

    return reply.send(await loadYear(year))
  })

  /**
   * Eine Zahlung: die abgehakten Monate, das Fastopfer je Monat und das
   * verrechnete Guthaben aus Steuern, Krankenkasse und Säule 3a samt den
   * Jahren, aus denen es stammt.
   *
   * Der Zehnte kommt nicht aus dem Formular, sondern aus dem erfassten
   * Einkommen dieser Monate – gerechnet mit derselben Funktion wie die
   * Vorschau im Fenster. Ein Betrag, den der Server selbst kennt, soll nicht
   * über das Netz gereicht werden können. Dasselbe gilt für das Guthaben: Was
   * in einem Jahr der Steuern, der Krankenkasse oder der Säule 3a noch offen
   * ist, weiss der Server.
   */
  fastify.post('/api/finanzen/:year/zahlungen', async (request, reply) => {
    const user = request.user
    if (!user) return reply.status(401).send(unauthorized())

    const params = yearParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const parsed = createPaymentSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send(validationError(parsed.error))

    const { year } = params.data
    const stand = await loadYear(year)
    const rechnung = computePayment(
      stand.entries,
      { ...parsed.data, taxYears: taxYearsOfPayment(parsed.data.taxYears, year) },
      stand.taxYears,
      stand.healthInsuranceYears,
      stand.pillar3aYears,
    )

    const gemeinsam = {
      year,
      paidOn: parsed.data.paidOn,
      coversMonths: rechnung.months.join(','),
      createdBy: user.id,
    }

    // Alle Zeilen entstehen in einer Transaktion: Eine halbe Zahlung wäre
    // schlimmer als keine.
    db.transaction((tx) => {
      // Der Zehnte wird immer festgehalten, auch mit 0 – er ist es, der die
      // abgehakten Monate abrechnet, und ein Monat ohne Lohn will genauso
      // abgehakt werden wie einer mit.
      const zehntenId = randomUUID()
      tx.insert(donations)
        .values({
          ...gemeinsam,
          id: zehntenId,
          kind: 'zehnten',
          amountCents: rechnung.netTithingCents,
          taxAppliedCents: rechnung.taxAppliedCents,
          healthInsuranceAppliedCents: rechnung.healthInsuranceAppliedCents,
          pillar3aAppliedCents: rechnung.pillar3aAppliedCents,
        })
        .run()

      if (rechnung.taxCredits.length > 0) {
        tx.insert(donationTaxCredits)
          .values(
            rechnung.taxCredits.map((credit) => ({
              donationId: zehntenId,
              taxYear: credit.taxYear,
              amountCents: credit.amountCents,
            })),
          )
          .run()
      }

      if (rechnung.healthInsuranceCredits.length > 0) {
        tx.insert(donationHealthInsuranceCredits)
          .values(
            rechnung.healthInsuranceCredits.map((credit) => ({
              donationId: zehntenId,
              year: credit.year,
              amountCents: credit.amountCents,
            })),
          )
          .run()
      }

      if (rechnung.pillar3aCredits.length > 0) {
        tx.insert(donationPillar3aCredits)
          .values(
            rechnung.pillar3aCredits.map((credit) => ({
              donationId: zehntenId,
              year: credit.year,
              amountCents: credit.amountCents,
            })),
          )
          .run()
      }

      if (rechnung.fastOfferingCents > 0) {
        tx.insert(donations)
          .values({
            ...gemeinsam,
            id: randomUUID(),
            kind: 'fastopfer',
            amountCents: rechnung.fastOfferingCents,
            // Das Fastopfer verrechnet keinen Abzug; die Monate stehen nur
            // dabei, damit auf dem Beleg steht, wofür es geleistet wurde.
            taxAppliedCents: 0,
            healthInsuranceAppliedCents: 0,
            pillar3aAppliedCents: 0,
          })
          .run()
      }
    })

    return reply.status(201).send(await loadYear(year))
  })

  fastify.delete('/api/finanzen/:year/zahlungen/:id', async (request, reply) => {
    const params = yearParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const { id } = request.params as { id: string }
    const deleted = await db
      .delete(donations)
      .where(and(eq(donations.year, params.data.year), eq(donations.id, id)))
      .returning({ id: donations.id })

    if (deleted.length === 0) return reply.status(404).send(notFound('Zahlung nicht gefunden.'))

    // Abrechnungsstand und verrechnete Abzüge folgen den Zahlungen: Mit der
    // gelöschten Zeile verschwindet auch, was sie abgedeckt hat – ihre
    // Verrechnungen gehen per Fremdschlüssel mit, und das Guthaben steht in
    // seinem Jahr wieder offen.
    return reply.send(await loadYear(params.data.year))
  })

  /**
   * Jahresübersicht als CSV. Semikolon als Trennzeichen und ein BOM voran –
   * so öffnet Excel die Datei ohne Import-Dialog und mit richtigen Umlauten.
   */
  fastify.get('/api/finanzen/:year/export.csv', async (request, reply) => {
    const params = yearParamSchema.safeParse(request.params)
    if (!params.success) return reply.status(400).send(validationError(params.error))

    const {
      year,
      figures,
      taxEntries: steuern,
      healthInsuranceEntries: krankenkasse,
      pillar3aEntries: saeule3a,
      donations: paid,
    } = await loadYear(params.data.year)

    const rows = [
      ['Monat', 'Einkommen', 'Zehnter (10 %)'],
      ...figures.months
        .filter((month) => month.entered)
        .map((month) => [
          monthName(month.month),
          formatAmount(month.incomeCents),
          formatAmount(month.tithingCents),
        ]),
      [],
      ['Einkommen', formatAmount(figures.totalIncomeCents)],
      ['Zehnter geschuldet', formatAmount(figures.owedTithingCents)],
      ['Steuern verrechnet', formatAmount(figures.taxCreditAppliedCents)],
      ['Krankenkasse verrechnet', formatAmount(figures.healthInsuranceCreditAppliedCents)],
      ['Säule 3a verrechnet', formatAmount(figures.pillar3aCreditAppliedCents)],
      ['Zehnter bezahlt', formatAmount(figures.paidTithingCents)],
      ['Noch offen', formatAmount(figures.openTithingCents)],
      ['Abgerechnete Monate', monthListLabel(figures.settledMonths) || '–'],
      [],
      // Die Steuern dieses Jahres mit ihren Beträgen – verrechnet werden sie
      // womöglich erst mit den Zahlungen eines späteren Jahres.
      [`Steuern ${year}`, 'Betrag'],
      ...steuern.map((entry) => [entry.label || 'Steuern', formatAmount(entry.amountCents)]),
      ['Total', formatAmount(figures.taxTotalCents)],
      ['Davon verrechenbar (10 %)', formatAmount(figures.taxCreditTotalCents)],
      ['Davon noch nicht verrechnet', formatAmount(figures.taxCreditOpenCents)],
      [],
      [`Krankenkasse ${year}`, 'Betrag'],
      ...krankenkasse.map((entry) => [
        entry.label || 'Krankenkasse',
        formatAmount(entry.amountCents),
      ]),
      ['Total', formatAmount(figures.healthInsuranceTotalCents)],
      ['Davon verrechenbar (10 %)', formatAmount(figures.healthInsuranceCreditTotalCents)],
      ['Davon noch nicht verrechnet', formatAmount(figures.healthInsuranceCreditOpenCents)],
      [],
      [`Säule 3a ${year}`, 'Betrag'],
      ...saeule3a.map((entry) => [entry.label || 'Säule 3a', formatAmount(entry.amountCents)]),
      ['Total', formatAmount(figures.pillar3aTotalCents)],
      ['Davon verrechenbar (10 %)', formatAmount(figures.pillar3aCreditTotalCents)],
      ['Davon noch nicht verrechnet', formatAmount(figures.pillar3aCreditOpenCents)],
      [],
      // Die Belege gehören in dieselbe Datei – sonst muss man fürs
      // Jahresgespräch zwei Sachen zusammensuchen.
      [
        'Zahlungen',
        'Datum',
        'Betrag',
        'Steuern verrechnet',
        'Aus Steuerjahr',
        'Krankenkasse verrechnet',
        'Aus Jahr der Krankenkasse',
        'Säule 3a verrechnet',
        'Aus Jahr der Säule 3a',
        'Rechnet ab für',
      ],
      ...paid.map((donation) => [
        DONATION_LABELS[donation.kind],
        donation.paidOn,
        formatAmount(donation.amountCents),
        donation.taxAppliedCents > 0 ? formatAmount(donation.taxAppliedCents) : '',
        donation.taxCredits.map((credit) => credit.taxYear).join(', '),
        donation.healthInsuranceAppliedCents > 0
          ? formatAmount(donation.healthInsuranceAppliedCents)
          : '',
        donation.healthInsuranceCredits.map((credit) => credit.year).join(', '),
        donation.pillar3aAppliedCents > 0 ? formatAmount(donation.pillar3aAppliedCents) : '',
        donation.pillar3aCredits.map((credit) => credit.year).join(', '),
        monthListLabel(donation.coversMonths),
      ]),
      [],
      ['Fastopfer einbezahlt', formatAmount(figures.paidFastOfferingCents)],
      ['Weitere Spenden', formatAmount(sumDonations(paid, 'andere'))],
    ]

    const csv = rows
      .map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(';'))
      .join('\r\n')

    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="zehnten-${year}.csv"`)
      .send(`﻿${csv}`)
  })
}

export default financeRoutes
