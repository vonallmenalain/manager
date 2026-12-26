/**
 * Das laufende Gespräch einer Person – eines, bis sie ein neues beginnt.
 */
import { randomUUID } from 'node:crypto'

import type { BetaContentBlockParam, BetaMessageParam } from '@anthropic-ai/sdk/resources/beta/messages'
import type { KiEintrag } from '@manager/shared'
import { eq, lt } from 'drizzle-orm'

import { db } from '../db/index.js'
import { kiGespraeche, type KiDateiRow, type KiGespraechRow } from '../db/schema.js'
import { blockFuer, dateienVon, loescheDatei, raeumeOrdnerAuf, type DateiPlatz } from './dateien.js'

/** Eine Nachricht, wie sie gespeichert ist: Dateien stehen nur als Verweis darin. */
export interface Nachricht {
  role: 'user' | 'assistant'
  content: (BetaContentBlockParam | DateiPlatz)[]
}

export interface Gespraech {
  id: string
  nachrichten: Nachricht[]
  verlauf: KiEintrag[]
}

function ausZeile(row: KiGespraechRow): Gespraech {
  return {
    id: row.id,
    nachrichten: JSON.parse(row.nachrichten) as Nachricht[],
    verlauf: JSON.parse(row.verlauf) as KiEintrag[],
  }
}

export async function ladeGespraech(userId: string): Promise<Gespraech | null> {
  const rows = await db.select().from(kiGespraeche).where(eq(kiGespraeche.userId, userId)).limit(1)
  return rows[0] ? ausZeile(rows[0]) : null
}

/** Das laufende Gespräch, oder ein leeres neues. */
export async function holeGespraech(userId: string): Promise<Gespraech> {
  await db.insert(kiGespraeche).values({ id: randomUUID(), userId }).onConflictDoNothing()
  const gespraech = await ladeGespraech(userId)
  if (!gespraech) throw new Error('Gespräch konnte nicht angelegt werden')
  return gespraech
}

export async function speichere({ id, nachrichten, verlauf }: Gespraech): Promise<void> {
  await db
    .update(kiGespraeche)
    .set({
      nachrichten: JSON.stringify(nachrichten),
      verlauf: JSON.stringify(verlauf),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(kiGespraeche.id, id))
}

async function loesche(id: string): Promise<void> {
  for (const datei of await dateienVon(id)) await loescheDatei(datei)
  await db.delete(kiGespraeche).where(eq(kiGespraeche.id, id))
}

export async function loescheGespraech(userId: string): Promise<void> {
  const gespraech = await ladeGespraech(userId)
  if (gespraech) await loesche(gespraech.id)
}

/** Vergessene Gespräche samt ihren Dateien. Was abgelegt wurde, bleibt natürlich. */
export async function raeumeGespraecheAuf(unbenutztMs: number): Promise<number> {
  const grenze = new Date(Date.now() - unbenutztMs).toISOString()
  const alte = await db
    .select({ id: kiGespraeche.id })
    .from(kiGespraeche)
    .where(lt(kiGespraeche.updatedAt, grenze))
  for (const { id } of alte) await loesche(id)
  await raeumeOrdnerAuf(60 * 60 * 1000)
  return alte.length
}

/** Setzt für die Anfrage den Inhalt der Dateien an ihre Stelle. */
export async function fuerAnbieter(
  nachrichten: readonly Nachricht[],
  dateien: readonly KiDateiRow[],
): Promise<BetaMessageParam[]> {
  const bloecke = new Map(
    await Promise.all(dateien.map(async (row) => [row.id, await blockFuer(row)] as const)),
  )
  return nachrichten.map(({ role, content }) => ({
    role,
    content: content.flatMap((block): BetaContentBlockParam[] =>
      block.type === 'ki_datei' ? (bloecke.get(block.id) ?? []) : [block],
    ),
  }))
}
