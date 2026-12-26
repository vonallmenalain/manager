/**
 * Was der Assistent tut oder tun möchte – jede Karte im Gespräch ist eine
 * Aktion. Sie entsteht als Vorschlag. Ausgeführt wird sie nach der Bestätigung
 * oder, bei „Direkt ausführen", gleich anschliessend.
 */
import { randomUUID } from 'node:crypto'

import type { Bereich, KiAktion, KiAktionStatus, KiAktionZeile } from '@manager/shared'
import { and, asc, eq, sql } from 'drizzle-orm'

import { db } from '../db/index.js'
import { kiAktionen, kiGespraeche, type KiAktionRow } from '../db/schema.js'
import {
  abdruck,
  findeWerkzeug,
  istHeikel,
  WerkzeugFehler,
  type Ausschnitt,
  type Getan,
  type Plan,
  type Ruf,
  type Schritt,
  type SchreibWerkzeug,
  type Umgebung,
} from './werkzeuge/index.js'

/** Wie „Rückgängig" in der Datenbank steht: mit dem Stand gleich nach der Aktion. */
interface Rueckweg {
  schritte: Schritt[]
  pruefung?: { ausschnitt: Ausschnitt; hash: string }
}

export function toApiAktion(row: KiAktionRow): KiAktion {
  return {
    id: row.id,
    nr: row.nr,
    titel: row.titel,
    zeilen: JSON.parse(row.zeilen) as KiAktionZeile[],
    status: row.status as KiAktionStatus,
    meldung: row.meldung,
    heikel: istHeikel(row.werkzeug),
    rueckgaengig: row.status === 'erledigt' && row.rueckgaengig !== null,
    pfad: row.status === 'erledigt' ? row.pfad : null,
    betrifft: JSON.parse(row.betrifft) as string[],
  }
}

export async function aktionenVon(gespraechId: string): Promise<KiAktionRow[]> {
  return db
    .select()
    .from(kiAktionen)
    .where(eq(kiAktionen.gespraechId, gespraechId))
    .orderBy(asc(kiAktionen.nr))
}

/**
 * Eine Aktion aus einem eigenen Gespräch – die der anderen Person gibt es hier
 * nicht. Dazu der Bereich des Gesprächs: Nur dort darf sie wirken.
 */
export async function findeAktion(
  id: string,
  userId: string,
): Promise<{ gespraechId: string; bereich: Bereich } | null> {
  const rows = await db
    .select({ gespraechId: kiAktionen.gespraechId, bereich: kiGespraeche.bereich })
    .from(kiAktionen)
    .innerJoin(kiGespraeche, eq(kiAktionen.gespraechId, kiGespraeche.id))
    .where(and(eq(kiAktionen.id, id), eq(kiGespraeche.userId, userId)))
    .limit(1)
  const fund = rows[0]
  return fund ? { ...fund, bereich: fund.bereich as Bereich } : null
}

export async function schlageVor(
  werkzeug: SchreibWerkzeug,
  eingabe: unknown,
  plan: Plan,
  gespraechId: string,
): Promise<KiAktionRow> {
  const jetzt = new Date().toISOString()
  const rows = await db
    .insert(kiAktionen)
    .values({
      id: randomUUID(),
      gespraechId,
      nr: sql`(SELECT coalesce(max(${kiAktionen.nr}), 0) + 1 FROM ${kiAktionen} WHERE ${kiAktionen.gespraechId} = ${gespraechId})`,
      werkzeug: werkzeug.name,
      eingabe: JSON.stringify(eingabe),
      titel: plan.titel,
      zeilen: JSON.stringify(plan.zeilen),
      betrifft: JSON.stringify(werkzeug.betrifft),
      createdAt: jetzt,
      updatedAt: jetzt,
    })
    .returning()
  const row = rows[0]
  if (!row) throw new Error('Aktion konnte nicht gespeichert werden')
  return row
}

async function aendere(
  row: KiAktionRow,
  werte: Partial<typeof kiAktionen.$inferInsert>,
): Promise<KiAktionRow> {
  const rows = await db
    .update(kiAktionen)
    .set({ ...werte, updatedAt: new Date().toISOString() })
    .where(eq(kiAktionen.id, row.id))
    .returning()
  return rows[0] ?? row
}

const inArbeit = new Set<string>()

/**
 * Lässt eine Aktion nur einmal zur selben Zeit laufen und mit ihrem neuesten
 * Stand: Ein Doppelklick auf „Bestätigen" soll nichts zweimal erfassen.
 */
async function einzeln<T>(id: string, tue: (row: KiAktionRow) => Promise<T>): Promise<T> {
  if (inArbeit.has(id)) throw new WerkzeugFehler('Das läuft bereits.')
  inArbeit.add(id)
  try {
    const rows = await db.select().from(kiAktionen).where(eq(kiAktionen.id, id)).limit(1)
    if (!rows[0]) throw new WerkzeugFehler('Diesen Vorschlag gibt es nicht mehr.')
    return await tue(rows[0])
  } finally {
    inArbeit.delete(id)
  }
}

async function erledige(
  row: KiAktionRow,
  plan: Plan,
  ruf: Ruf,
): Promise<{ row: KiAktionRow; getan: Getan }> {
  const getan = await plan.tue()

  let rueckweg: Rueckweg | null = null
  if (getan.rueckgaengig) {
    const { schritte, unveraendert } = getan.rueckgaengig
    rueckweg = {
      schritte,
      ...(unveraendert
        ? { pruefung: { ausschnitt: unveraendert, hash: await abdruck(ruf, unveraendert) } }
        : {}),
    }
  }
  const neu = await aendere(row, {
    status: 'erledigt',
    titel: plan.titel,
    zeilen: JSON.stringify(plan.zeilen),
    meldung: getan.meldung ?? null,
    kennung: getan.kennung ?? null,
    pfad: getan.pfad ?? null,
    rueckgaengig: rueckweg ? JSON.stringify(rueckweg) : null,
  })
  return { row: neu, getan }
}

/** „Direkt ausführen": der Plan ist eben erst entstanden und gilt noch. */
export async function fuehreGleichAus(
  id: string,
  plan: Plan,
  u: Umgebung,
): Promise<{ row: KiAktionRow; getan: Getan }> {
  return einzeln(id, async (row) => {
    try {
      return await erledige(row, plan, u.ruf)
    } catch (error) {
      const meldung = error instanceof WerkzeugFehler ? error.message : 'Das hat nicht geklappt.'
      await aendere(row, { status: 'fehler', meldung })
      throw error
    }
  })
}

/**
 * Nach der Bestätigung. Zwischen Vorschlag und Klick können Stunden liegen;
 * der Auftrag wird deshalb nochmals gegen die heutigen Daten geprüft. Scheitert
 * er, bleibt der Vorschlag stehen und lässt sich nochmals versuchen.
 */
export async function bestaetige(id: string, u: Umgebung): Promise<KiAktionRow> {
  return einzeln(id, async (row) => {
    if (row.status !== 'offen') throw new WerkzeugFehler('Dieser Vorschlag ist nicht mehr offen.')
    const werkzeug = findeWerkzeug(row.werkzeug, u.bereich)
    const eingabe = werkzeug?.eingabe.safeParse(JSON.parse(row.eingabe))
    if (werkzeug?.art !== 'schreiben' || !eingabe?.success) {
      // Ein Update der App hat das Werkzeug verändert, während er offen war.
      throw new WerkzeugFehler('Dieser Vorschlag passt nicht mehr zur App. Bitte nochmals fragen.')
    }
    const plan = await werkzeug.bereite(eingabe.data as never, { ...u, ausfuehren: true })
    return (await erledige(row, plan, u.ruf)).row
  })
}

export async function verwirf(id: string): Promise<KiAktionRow> {
  return einzeln(id, async (row) => {
    if (row.status !== 'offen') throw new WerkzeugFehler('Dieser Vorschlag ist nicht mehr offen.')
    return aendere(row, { status: 'verworfen' })
  })
}

export async function nimmZurueck(id: string, ruf: Ruf): Promise<KiAktionRow> {
  return einzeln(id, async (row) => {
    if (row.status !== 'erledigt' || !row.rueckgaengig) {
      throw new WerkzeugFehler('Das lässt sich nicht rückgängig machen.')
    }
    const { schritte, pruefung } = JSON.parse(row.rueckgaengig) as Rueckweg
    if (pruefung && (await abdruck(ruf, pruefung.ausschnitt)) !== pruefung.hash) {
      throw new WerkzeugFehler(
        'Inzwischen hat sich hier etwas geändert. Rückgängig würde das überschreiben – bitte von Hand anpassen.',
      )
    }
    for (const { methode, pfad, koerper } of schritte) {
      try {
        await ruf(methode, pfad, koerper)
      } catch (error) {
        // Schon weg ist auch weg.
        const schonWeg =
          methode === 'DELETE' && error instanceof WerkzeugFehler && error.status === 404
        if (!schonWeg) throw error
      }
    }
    return aendere(row, { status: 'zurueckgenommen', meldung: null })
  })
}
