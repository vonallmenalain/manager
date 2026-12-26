import {
  normalizeForSearch,
  type ShoppingItem,
  type ShoppingSection,
} from '@manager/shared'

import { rememberedSection } from '../../lib/shopping-items.js'
import {
  kennung,
  lesend,
  ohneUndefiniertes,
  schreibend,
  verlangeAenderung,
  WerkzeugFehler,
  z,
  zeilen,
  type Ruf,
  type Schritt,
  type Werkzeug,
} from './typen.js'

async function ladeListe(ruf: Ruf): Promise<ShoppingItem[]> {
  return (await ruf<{ items: ShoppingItem[] }>('GET', '/api/shopping')).items
}

async function ladeAbteilungen(ruf: Ruf): Promise<ShoppingSection[]> {
  return (await ruf<{ sections: ShoppingSection[] }>('GET', '/api/shopping/sections')).sections
}

function nameDerAbteilung(abteilungen: readonly ShoppingSection[], id: string): string {
  const abteilung = abteilungen.find((kandidat) => kandidat.id === id)
  if (!abteilung) throw new WerkzeugFehler('Diese Abteilung gibt es nicht.')
  return abteilung.name
}

/** Was gelöscht wird, kommt mit Kennung, Platz und Haken zurück. */
function zurueckholen(items: readonly ShoppingItem[]): Schritt {
  return {
    methode: 'POST',
    pfad: '/api/shopping/wiederherstellen',
    koerper: {
      items: items.map(({ id, text, sectionId, done, createdBy, doneBy, createdAt, doneAt }) => ({
        id,
        text,
        sectionId,
        done,
        createdBy,
        doneBy,
        createdAt,
        doneAt,
      })),
    },
  }
}

const anzahl = (wieViele: number) => (wieViele === 1 ? '1 Eintrag' : `${wieViele} Einträge`)
const aufzaehlung = (texte: readonly string[]) => texte.map((wert) => ({ name: '', wert }))

export const EINKAUF_WERKZEUGE: Werkzeug[] = [
  lesend({
    name: 'einkaufsliste_lesen',
    ort: 'Einkaufsliste',
    beschreibung: 'Die gemeinsame Einkaufsliste: offene und erledigte Einträge mit id und Abteilung.',
    eingabe: z.object({}),
    async lies(_eingabe, u) {
      const [items, abteilungen] = await Promise.all([ladeListe(u.ruf), ladeAbteilungen(u.ruf)])
      const zeige = (item: ShoppingItem) => ({
        id: item.id,
        text: item.text,
        abteilung: abteilungen.find((abteilung) => abteilung.id === item.sectionId)?.name ?? null,
      })
      return {
        offen: items.filter((item) => !item.done).map(zeige),
        erledigt: items.filter((item) => item.done).map(zeige),
      }
    },
  }),

  schreibend({
    name: 'einkauf_hinzufuegen',
    betrifft: ['shopping'],
    beschreibung:
      'Setzt Einträge auf die Einkaufsliste, alle auf einmal. Was schon offen dasteht, wird übersprungen und gemeldet; du musst die Liste vorher nicht lesen.',
    eingabe: z.object({
      eintraege: z
        .array(
          z.object({
            text: z
              .string()
              .trim()
              .min(1)
              .max(120)
              .describe('Was zu kaufen ist, Menge dahinter: "Milch 2 l", "Eier 10 Stück".'),
            abteilung_id: kennung
              .optional()
              .describe('Die passende Abteilung. Hat jemand den Artikel früher selbst eingeteilt, geht das vor.'),
          }),
        )
        .min(1)
        .max(50),
    }),
    async bereite({ eintraege }, u) {
      const [liste, abteilungen] = await Promise.all([ladeListe(u.ruf), ladeAbteilungen(u.ruf)])
      const gesehen = new Set(
        liste.filter((item) => !item.done).map((item) => normalizeForSearch(item.text)),
      )
      const neu: typeof eintraege = []
      const doppelt: string[] = []
      for (const eintrag of eintraege) {
        if (eintrag.abteilung_id) nameDerAbteilung(abteilungen, eintrag.abteilung_id)
        const schluessel = normalizeForSearch(eintrag.text)
        if (gesehen.has(schluessel)) doppelt.push(eintrag.text)
        else neu.push(eintrag)
        gesehen.add(schluessel)
      }
      if (neu.length === 0) {
        throw new WerkzeugFehler(`Steht schon alles offen auf der Liste: ${doppelt.join(', ')}.`)
      }

      return {
        titel: `${anzahl(neu.length)} auf die Einkaufsliste`,
        zeilen: aufzaehlung(neu.map((eintrag) => eintrag.text)),
        async tue() {
          const angelegt: ShoppingItem[] = []
          for (const { text, abteilung_id } of neu) {
            // Eine mitgeschickte Abteilung merkt sich die Liste als Entscheid
            // für diesen Artikel. Der Vorschlag der KI soll deshalb nur
            // gelten, wo noch niemand selbst entschieden hat.
            const gelernt = abteilung_id
              ? await rememberedSection(normalizeForSearch(text))
              : null
            const { item } = await u.ruf<{ item: ShoppingItem }>('POST', '/api/shopping', {
              text,
              ...(abteilung_id && !gelernt ? { sectionId: abteilung_id } : {}),
            })
            angelegt.push(item)
          }
          return {
            ergebnis: {
              hinzugefuegt: angelegt.map(({ id, text }) => ({ id, text })),
              ...(doppelt.length > 0 ? { standen_schon_auf_der_liste: doppelt } : {}),
            },
            ...(doppelt.length > 0
              ? { meldung: `Stand schon auf der Liste: ${doppelt.join(', ')}` }
              : {}),
            pfad: '/einkauf',
            rueckgaengig: {
              schritte: angelegt.map(({ id }) => ({
                methode: 'DELETE' as const,
                pfad: `/api/shopping/${id}`,
              })),
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'einkauf_aendern',
    betrifft: ['shopping'],
    beschreibung:
      'Ändert Einträge der Einkaufsliste: abhaken (erledigt true), wieder öffnen (false), umbenennen oder in eine andere Abteilung verschieben.',
    eingabe: z.object({
      eintraege: z
        .array(
          z.object({
            id: kennung,
            text: z.string().trim().min(1).max(120).optional(),
            abteilung_id: kennung.optional(),
            erledigt: z.boolean().optional(),
          }),
        )
        .min(1)
        .max(100),
    }),
    async bereite({ eintraege }, u) {
      const [liste, abteilungen] = await Promise.all([ladeListe(u.ruf), ladeAbteilungen(u.ruf)])
      const aenderungen = eintraege.map(({ id, text, abteilung_id, erledigt }) => {
        const vorher = liste.find((item) => item.id === id)
        if (!vorher) throw new WerkzeugFehler('Einen dieser Einträge gibt es nicht mehr.')
        const neu = ohneUndefiniertes({ text, sectionId: abteilung_id, done: erledigt })
        verlangeAenderung(neu)
        const teile = [
          erledigt === true && 'erledigt',
          erledigt === false && 'wieder offen',
          text !== undefined && `neu „${text}"`,
          abteilung_id && `nach ${nameDerAbteilung(abteilungen, abteilung_id)}`,
        ].filter(Boolean)
        return {
          id,
          neu,
          alt: { text: vorher.text, sectionId: vorher.sectionId, done: vorher.done },
          zeile: { name: vorher.text, wert: teile.join(', ') },
        }
      })
      return {
        titel: `Einkaufsliste: ${anzahl(aenderungen.length)} ändern`,
        zeilen: aenderungen.map((aenderung) => aenderung.zeile),
        async tue() {
          for (const { id, neu } of aenderungen) await u.ruf('PATCH', `/api/shopping/${id}`, neu)
          return {
            ergebnis: { geaendert: aenderungen.length },
            pfad: '/einkauf',
            rueckgaengig: {
              schritte: aenderungen.map(({ id, neu, alt }) => ({
                methode: 'PATCH' as const,
                pfad: `/api/shopping/${id}`,
                // Nur zurück, was sich geändert hat – sonst lernte die Liste
                // aus dem Zurücknehmen eine Abteilung, die niemand gewählt hat.
                koerper: Object.fromEntries(
                  Object.entries(alt).filter(([feld]) => feld in neu),
                ),
              })),
              unveraendert: {
                pfad: '/api/shopping',
                feld: 'items',
                wo: { id: aenderungen.map(({ id }) => id) },
                felder: ['id', 'text', 'sectionId', 'done'],
              },
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'einkauf_loeschen',
    betrifft: ['shopping'],
    beschreibung:
      'Entfernt Einträge von der Einkaufsliste: bestimmte (ids) oder alle erledigten (alle_erledigten true).',
    eingabe: z.object({
      ids: z.array(kennung).max(200).optional(),
      alle_erledigten: z.boolean().optional(),
    }),
    async bereite({ ids = [], alle_erledigten }, u) {
      const liste = await ladeListe(u.ruf)
      const weg = liste.filter(
        (item) => ids.includes(item.id) || (alle_erledigten === true && item.done),
      )
      if (weg.length === 0) throw new WerkzeugFehler('Auf der Liste steht nichts, was dazu passt.')
      return {
        titel: `${anzahl(weg.length)} von der Einkaufsliste entfernen`,
        zeilen: aufzaehlung(weg.map((item) => item.text)),
        async tue() {
          for (const { id } of weg) await u.ruf('DELETE', `/api/shopping/${id}`)
          return {
            ergebnis: { entfernt: weg.map((item) => item.text) },
            pfad: '/einkauf',
            rueckgaengig: { schritte: [zurueckholen(weg)] },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'einkaufsabteilung_speichern',
    betrifft: ['shopping', 'shopping-sections'],
    beschreibung:
      'Legt eine Abteilung der Einkaufsliste an (ohne id) oder benennt eine um (mit id).',
    eingabe: z.object({ id: kennung.optional(), name: z.string().trim().min(1).max(40) }),
    async bereite({ id, name }, u) {
      const pfad = '/api/shopping/sections'
      if (id) {
        const vorher = nameDerAbteilung(await ladeAbteilungen(u.ruf), id)
        return {
          titel: 'Abteilung umbenennen',
          zeilen: zeilen(['Bisher', vorher], ['Neu', name]),
          async tue() {
            await u.ruf('PATCH', `${pfad}/${id}`, { name })
            return {
              ergebnis: { id },
              kennung: id,
              rueckgaengig: {
                schritte: [{ methode: 'PATCH', pfad: `${pfad}/${id}`, koerper: { name: vorher } }],
                unveraendert: { pfad, feld: 'sections', wo: { id }, felder: ['name'] },
              },
            }
          },
        }
      }
      return {
        titel: 'Abteilung anlegen',
        zeilen: zeilen(['Name', name]),
        async tue() {
          const { section } = await u.ruf<{ section: ShoppingSection }>('POST', pfad, { name })
          return {
            ergebnis: { id: section.id },
            kennung: section.id,
            rueckgaengig: { schritte: [{ methode: 'DELETE', pfad: `${pfad}/${section.id}` }] },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'einkaufsabteilung_loeschen',
    heikel: true,
    betrifft: ['shopping', 'shopping-sections'],
    beschreibung:
      'Löscht eine Abteilung der Einkaufsliste. Ihre Einträge wandern in die Sammelabteilung.',
    eingabe: z.object({ id: kennung }),
    async bereite({ id }, u) {
      const name = nameDerAbteilung(await ladeAbteilungen(u.ruf), id)
      return {
        titel: 'Abteilung löschen',
        zeilen: zeilen(['Abteilung', name], ['Einträge', 'wandern in die Sammelabteilung']),
        async tue() {
          await u.ruf('DELETE', `/api/shopping/sections/${id}`)
          return { ergebnis: { geloescht: true } }
        },
      }
    },
  }),
]
