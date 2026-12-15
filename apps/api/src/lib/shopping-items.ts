/**
 * Wie ein neuer Eintrag zu seiner Abteilung kommt – für die App und für das
 * Widget auf dem Startbildschirm (routes/widget.ts). Stünde das zweimal da,
 * sortierte das Widget „Milch" irgendwann anders ein als die App.
 */
import {
  catchAllSection,
  guessSection,
  sameSectionName,
  type ShoppingSection,
} from '@manager/shared'
import { eq } from 'drizzle-orm'

import { db } from '../db/index.js'
import { shoppingMemory } from '../db/schema.js'

/**
 * Die zuletzt gemerkte Abteilung für diesen Artikel.
 *
 * Damit lernt die Liste ohne Zutun: Wer „Vollmilch" einmal von „Sonstiges"
 * nach „Molkerei" verschiebt, findet es beim nächsten Einkauf gleich richtig.
 */
export async function rememberedSection(normalized: string): Promise<string | null> {
  const rows = await db
    .select({ sectionId: shoppingMemory.sectionId })
    .from(shoppingMemory)
    .where(eq(shoppingMemory.normalizedText, normalized))
    .limit(1)

  return rows[0]?.sectionId ?? null
}

/** Hält die Zuordnung fest, sobald sie von Hand gesetzt oder bestätigt wurde. */
export async function remember(normalized: string, sectionId: string): Promise<void> {
  await db
    .insert(shoppingMemory)
    .values({ normalizedText: normalized, sectionId })
    .onConflictDoUpdate({
      target: shoppingMemory.normalizedText,
      set: { sectionId, updatedAt: new Date().toISOString() },
    })
}

/**
 * Die Abteilung für einen Eintrag, den noch nie jemand einsortiert hat.
 *
 * `guessSection` kennt nur die Namen der Erstausstattung – es rät anhand von
 * Stichwörtern und weiss nichts von den Abteilungen dieses Haushalts. Der
 * geratene Name wird deshalb hier nachgeschlagen: Wurde „Molkerei" in
 * „Kühlregal" umbenannt oder gelöscht, greift der Sammelposten.
 */
export function guessSectionId(sections: readonly ShoppingSection[], text: string): string | undefined {
  const guessed = guessSection(text)
  const hit = sections.find((section) => sameSectionName(section.name, guessed))
  return (hit ?? catchAllSection(sections))?.id
}
