/**
 * Personen, Kategorien und Abteilungen – worauf sich fast jeder Auftrag bezieht.
 *
 * Sie gehen schon mit der ersten Frage eines Gesprächs mit. „Leg das unter
 * Versicherungen ab" braucht damit keinen Umweg über ein Werkzeug.
 */
import {
  categoryLabel,
  type Category,
  type PublicUser,
  type ShoppingSection,
} from '@manager/shared'
import { and, eq } from 'drizzle-orm'

import { db } from '../../db/index.js'
import { kiAktionen } from '../../db/schema.js'
import {
  kennung,
  lesend,
  schreibend,
  WerkzeugFehler,
  z,
  zeilen,
  type Ruf,
  type Umgebung,
  type Werkzeug,
} from './typen.js'

const kategorienPfad = (u: Umgebung): string => `/api/categories?bereich=${u.bereich}`

export async function ladeKategorien(u: Umgebung): Promise<Category[]> {
  return (await u.ruf<{ categories: Category[] }>('GET', kategorienPfad(u))).categories
}

export async function ladePersonen(ruf: Ruf): Promise<PublicUser[]> {
  return (await ruf<{ users: PublicUser[] }>('GET', '/api/users')).users
}

/** Der Vorname genügt zum Zuordnen. Mail und Rechte gehen die KI nichts an. */
export async function stammdaten(u: Umgebung): Promise<Record<string, unknown>> {
  const alle = await ladeKategorien(u)
  const kategorien = alle.map(({ id }) => ({ id, name: categoryLabel(alle, id) }))
  // In der Sammlung ist niemand zuständig und nichts einzukaufen.
  if (u.bereich === 'docbase') return { kategorien }

  const [personen, { sections }] = await Promise.all([
    ladePersonen(u.ruf),
    u.ruf<{ sections: ShoppingSection[] }>('GET', '/api/shopping/sections'),
  ])
  return {
    personen: personen.map((person) => ({ id: person.id, name: person.name })),
    kategorien,
    abteilungen_der_einkaufsliste: sections.map(({ id, name }) => ({ id, name })),
  }
}

/** Steht im Auftrag statt einer Kennung: die Kategorie, die Vorschlag V3 anlegt. */
const BEZUG = /^V(\d+)$/i

export const kategorieFeld = kennung.describe(
  'id einer Kategorie. Legt ein Vorschlag die Kategorie erst an, seine Nummer, z.B. "V2".',
)

export interface GewaehlteKategorie {
  id: string | null
  name: string
}

/** Sucht die Kategorie zum Auftrag; `null` heisst „Unsortiert". */
export async function findeKategorie(
  wert: string | null | undefined,
  u: Umgebung,
): Promise<GewaehlteKategorie> {
  if (!wert) return { id: null, name: 'Unsortiert' }

  const bezug = BEZUG.exec(wert)
  if (bezug) {
    const rows = await db
      .select()
      .from(kiAktionen)
      .where(and(eq(kiAktionen.gespraechId, u.gespraechId), eq(kiAktionen.nr, Number(bezug[1]))))
      .limit(1)
    const aktion = rows[0]
    if (!aktion || aktion.werkzeug !== 'kategorie_speichern') {
      throw new WerkzeugFehler(`${wert} ist keine neue Kategorie.`)
    }
    if (aktion.status !== 'erledigt') {
      if (u.ausfuehren || aktion.status !== 'offen') {
        throw new WerkzeugFehler(`Zuerst V${aktion.nr} bestätigen – dort entsteht die Kategorie.`)
      }
      const { name } = JSON.parse(aktion.eingabe) as { name: string }
      return { id: null, name: `${name} (neu, V${aktion.nr})` }
    }
    return findeKategorie(aktion.kennung, u)
  }

  const kategorien = await ladeKategorien(u)
  if (!kategorien.some((kategorie) => kategorie.id === wert)) {
    throw new WerkzeugFehler('Diese Kategorie gibt es nicht.')
  }
  return { id: wert, name: categoryLabel(kategorien, wert) }
}

export async function findePerson(id: string, ruf: Ruf): Promise<PublicUser> {
  const person = (await ladePersonen(ruf)).find((kandidat) => kandidat.id === id)
  if (!person) throw new WerkzeugFehler('Diese Person gibt es nicht.')
  return person
}

export const STAMMDATEN_WERKZEUGE: Werkzeug[] = [
  lesend({
    name: 'stammdaten_lesen',
    ort: 'Kategorien',
    beschreibung:
      'Personen im Haushalt, alle Kategorien und die Abteilungen der Einkaufsliste mit ihrer id. Steht schon bei der ersten Frage; nur nötig, wenn sich seither etwas geändert hat.',
    eingabe: z.object({}),
    lies: (_eingabe, u) => stammdaten(u),
  }),

  schreibend({
    name: 'kategorie_speichern',
    betrifft: ['categories', 'documents', 'notes'],
    beschreibung:
      'Legt eine Kategorie für Dokumente und Notizen an (ohne id) oder benennt eine um (mit id). Es gibt zwei Ebenen. Umbenennen dürfen nur Verwalter.',
    eingabe: z.object({
      id: kennung.optional(),
      name: z.string().trim().min(1).max(40),
      hauptkategorie_id: kategorieFeld
        .optional()
        .describe('Nur beim Anlegen einer Unterkategorie: die Kategorie darüber.'),
    }),
    async bereite({ id, name, hauptkategorie_id }, u) {
      if (id) {
        const vorher = (await ladeKategorien(u)).find((kategorie) => kategorie.id === id)
        if (!vorher) throw new WerkzeugFehler('Diese Kategorie gibt es nicht.')
        return {
          titel: 'Kategorie umbenennen',
          zeilen: zeilen(['Bisher', vorher.name], ['Neu', name]),
          async tue() {
            await u.ruf('PATCH', `/api/categories/${id}`, { name })
            return {
              ergebnis: { id },
              kennung: id,
              rueckgaengig: {
                schritte: [
                  { methode: 'PATCH', pfad: `/api/categories/${id}`, koerper: { name: vorher.name } },
                ],
                unveraendert: {
                  pfad: kategorienPfad(u),
                  feld: 'categories',
                  wo: { id },
                  felder: ['name'],
                },
              },
            }
          },
        }
      }

      const haupt = hauptkategorie_id ? await findeKategorie(hauptkategorie_id, u) : null
      return {
        titel: 'Kategorie anlegen',
        zeilen: zeilen(['Name', name], ['Unter', haupt?.name]),
        async tue() {
          const { category } = await u.ruf<{ category: Category }>('POST', '/api/categories', {
            name,
            bereich: u.bereich,
            parentId: haupt?.id ?? null,
          })
          // Ohne „Rückgängig": Löschen darf nur der Verwalter, und bis dahin
          // kann schon ein Dokument darin liegen.
          return { ergebnis: { id: category.id, name }, kennung: category.id }
        },
      }
    },
  }),

  schreibend({
    name: 'kategorie_loeschen',
    heikel: true,
    betrifft: ['categories', 'documents', 'notes'],
    beschreibung:
      'Löscht eine Kategorie samt ihren Unterkategorien. Ihre Dokumente und Notizen bleiben und sind danach unsortiert. Dürfen nur Verwalter.',
    eingabe: z.object({ id: kennung }),
    async bereite({ id }, u) {
      const kategorie = await findeKategorie(id, u)
      return {
        titel: 'Kategorie löschen',
        zeilen: zeilen(['Kategorie', kategorie.name], ['Inhalt', 'bleibt erhalten, unsortiert']),
        async tue() {
          await u.ruf('DELETE', `/api/categories/${kategorie.id}`)
          return { ergebnis: { geloescht: true } }
        },
      }
    },
  }),
]
