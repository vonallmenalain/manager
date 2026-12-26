import {
  categoryLabel,
  NOTE_BODY_MAX,
  NOTE_COLOR_LABELS,
  NOTE_COLORS,
  NOTE_TITLE_MAX,
  parseChecklist,
  serializeChecklist,
  type Category,
  type Note,
} from '@manager/shared'

import {
  ergaenzterText,
  ersetzterText,
  geaenderteListe,
  neuerText,
} from './notiztext.js'
import { findeKategorie, kategorieFeld, ladeKategorien } from './stammdaten.js'
import {
  kennung,
  lesend,
  schreibend,
  WerkzeugFehler,
  z,
  zeilen,
  type Umgebung,
  type Werkzeug,
} from './typen.js'

/** So viele Treffer kommen mit ganzem Text, darüber nur mit dem Anfang. */
const GANZ_BIS = 5
const ANFANG = 200
const HOECHSTENS = 60

const notizenPfad = (u: Umgebung): string => `/api/notes?bereich=${u.bereich}`

/** Wohin die Karte einer Notiz führt. In der DocBase steht sie in der Sammlung. */
const seiteVon = (id: string, u: Umgebung): string =>
  u.bereich === 'docbase' ? `/?notiz=${id}` : `/notizen?notiz=${id}`

// Nur die Notizen des eigenen Bereichs. Die Routen für eine einzelne prüfen
// ihn nicht: Jede Kennung wird deshalb hier nachgeschlagen, bevor etwas geschieht.
async function ladeNotizen(u: Umgebung, suche?: string, kategorie?: string): Promise<Note[]> {
  const pfad = [
    notizenPfad(u),
    ...(suche ? [`q=${encodeURIComponent(suche)}`] : []),
    ...(kategorie ? [`categoryId=${encodeURIComponent(kategorie)}`] : []),
  ].join('&')
  return (await u.ruf<{ notes: Note[] }>('GET', pfad)).notes
}

async function findeNotiz(id: string, u: Umgebung): Promise<Note> {
  const notiz = (await ladeNotizen(u)).find((kandidat) => kandidat.id === id)
  if (!notiz) throw new WerkzeugFehler('Diese Notiz gibt es nicht.')
  return notiz
}

function titelVon(notiz: Pick<Note, 'title' | 'body' | 'kind'>): string {
  if (notiz.title) return notiz.title
  const erste =
    notiz.kind === 'liste' ? parseChecklist(notiz.body)[0]?.text : notiz.body.trim().split('\n')[0]
  return (erste ?? 'Ohne Titel').slice(0, 60)
}

function zeige(notiz: Note, kategorien: readonly Category[], ganz: boolean) {
  const kopf = {
    id: notiz.id,
    titel: notiz.title,
    art: notiz.kind === 'liste' ? 'checkliste' : 'text',
    kategorie: categoryLabel(kategorien, notiz.categoryId),
    angeheftet: notiz.pinned,
    fuer_beide_sichtbar: notiz.shared,
    farbe: notiz.color,
    geaendert: notiz.updatedAt.slice(0, 10),
  }
  if (notiz.kind === 'liste') {
    const punkte = parseChecklist(notiz.body)
    return {
      ...kopf,
      offen: punkte.filter((punkt) => !punkt.done).map((punkt) => punkt.text),
      erledigt: ganz
        ? punkte.filter((punkt) => punkt.done).map((punkt) => punkt.text)
        : punkte.filter((punkt) => punkt.done).length,
    }
  }
  if (ganz || notiz.body.length <= ANFANG) return { ...kopf, text: notiz.body }
  return { ...kopf, text_anfang: notiz.body.slice(0, ANFANG) }
}

/** So, wie die Route eine Notiz entgegennimmt: immer ganz. */
function felder(notiz: Note) {
  return {
    title: notiz.title,
    body: notiz.body,
    bodyRich: notiz.bodyRich,
    kind: notiz.kind,
    bereich: notiz.bereich,
    categoryId: notiz.categoryId,
    pinned: notiz.pinned,
    shared: notiz.shared,
    color: notiz.color,
  }
}

const gekuerzt = (text: string) => (text.length > 300 ? `${text.slice(0, 300)} …` : text)

const titel = z.string().trim().max(NOTE_TITLE_MAX)
const inhalt = z
  .string()
  .max(NOTE_BODY_MAX)
  .describe('Reiner Text; "- " am Zeilenanfang wird zum Listenpunkt, **so** wird fett.')
const farbe = z.enum(NOTE_COLORS)
const fuerBeide = z
  .boolean()
  .describe('Ob die andere Person im Haushalt die Notiz sieht. Ohne ausdrücklichen Wunsch weglassen.')

export const NOTIZ_WERKZEUGE: Werkzeug[] = [
  lesend({
    name: 'notizen_suchen',
    ort: 'Notizen',
    beschreibung:
      'Sucht Notizen und Checklisten. Ohne suche alle, die zuletzt geänderten zuerst. Bis fünf Treffer kommen mit ganzem Inhalt, sonst nur mit dem Anfang.',
    eingabe: z.object({
      suche: z
        .string()
        .max(100)
        .optional()
        .describe('Ein Wort oder Wortteil, das genau so in Titel oder Text steht.'),
      kategorie_id: kennung.optional(),
    }),
    async lies({ suche, kategorie_id }, u) {
      const [notizen, kategorien] = await Promise.all([
        ladeNotizen(u, suche, kategorie_id),
        ladeKategorien(u),
      ])
      return {
        anzahl: notizen.length,
        notizen: notizen
          .slice(0, HOECHSTENS)
          .map((notiz) => zeige(notiz, kategorien, notizen.length <= GANZ_BIS)),
      }
    },
  }),

  lesend({
    name: 'notiz_lesen',
    ort: 'Notizen',
    beschreibung: 'Eine Notiz oder Checkliste mit ganzem Inhalt.',
    eingabe: z.object({ id: kennung }),
    async lies({ id }, u) {
      return zeige(await findeNotiz(id, u), await ladeKategorien(u), true)
    },
  }),

  schreibend({
    name: 'notiz_anlegen',
    betrifft: ['notes'],
    beschreibung:
      'Erfasst eine neue Notiz: entweder mit text oder als Checkliste mit punkte. Was zu kaufen ist, gehört auf die Einkaufsliste, nicht hierher.',
    eingabe: z.object({
      titel: titel.optional(),
      text: inhalt.optional(),
      punkte: z
        .array(z.string().trim().min(1).max(500))
        .max(200)
        .optional()
        .describe('Für eine Checkliste, statt text.'),
      kategorie_id: kategorieFeld.optional(),
      angeheftet: z.boolean().optional(),
      fuer_beide_sichtbar: fuerBeide.optional(),
      farbe: farbe.optional(),
    }),
    async bereite(eingabe, u) {
      const { text, punkte, angeheftet, fuer_beide_sichtbar: geteilt } = eingabe
      if (text && punkte?.length) {
        throw new WerkzeugFehler('Entweder text oder punkte, nicht beides.')
      }
      const ueberschrift = eingabe.titel ?? ''
      if (!ueberschrift && !text?.trim() && !punkte?.length) {
        throw new WerkzeugFehler('Die Notiz ist leer.')
      }
      const kategorie = await findeKategorie(eingabe.kategorie_id, u)
      const wert = neuerText(text ?? '')
      const liste = punkte?.map((punkt) => punkt.replace(/\s+/g, ' ')) ?? null

      return {
        titel: liste ? 'Checkliste erfassen' : 'Notiz erfassen',
        zeilen: [
          ...zeilen(
            ['Titel', ueberschrift],
            ['Text', gekuerzt(wert.text)],
            ['Kategorie', eingabe.kategorie_id && kategorie.name],
            ['Angeheftet', angeheftet && 'Ja'],
            ['Sichtbar', geteilt && 'für beide'],
            ['Farbe', eingabe.farbe && NOTE_COLOR_LABELS[eingabe.farbe]],
          ),
          ...(liste ?? []).map((punkt) => ({ name: '', wert: punkt })),
        ],
        async tue() {
          const { note } = await u.ruf<{ note: Note }>('POST', '/api/notes', {
            title: ueberschrift,
            body: liste
              ? serializeChecklist(liste.map((punkt) => ({ text: punkt, done: false })))
              : wert.text,
            bodyRich: liste ? null : wert.rich,
            kind: liste ? 'liste' : 'text',
            bereich: u.bereich,
            categoryId: kategorie.id,
            pinned: angeheftet ?? false,
            shared: geteilt ?? false,
            color: eingabe.farbe ?? 'default',
          })
          return {
            ergebnis: { id: note.id, fuer_beide_sichtbar: note.shared },
            kennung: note.id,
            pfad: seiteVon(note.id, u),
            rueckgaengig: { schritte: [{ methode: 'DELETE', pfad: `/api/notes/${note.id}` }] },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'notiz_aendern',
    betrifft: ['notes'],
    beschreibung:
      'Ändert eine Notiz; nur Angegebenes ändert sich. Zum Ergänzen anhaengen nehmen: text ersetzt den ganzen Inhalt und löscht dessen Formatierung. Bei einer Checkliste punkte nehmen.',
    eingabe: z.object({
      id: kennung,
      titel: titel.optional(),
      text: inhalt.optional(),
      anhaengen: inhalt.optional().describe('Kommt unten an eine Textnotiz.'),
      punkte: z
        .array(
          z.object({
            text: z.string().trim().min(1).max(500).describe('Bei bestehenden der genaue Text.'),
            aktion: z.enum(['hinzufuegen', 'abhaken', 'oeffnen', 'entfernen']),
          }),
        )
        .max(200)
        .optional(),
      kategorie_id: kategorieFeld.nullable().optional(),
      angeheftet: z.boolean().optional(),
      fuer_beide_sichtbar: fuerBeide.optional(),
      farbe: farbe.optional(),
    }),
    async bereite(eingabe, u) {
      const vorher = await findeNotiz(eingabe.id, u)
      const { text, anhaengen, punkte, angeheftet, fuer_beide_sichtbar: geteilt } = eingabe
      const neu = felder(vorher)
      const kategorie =
        eingabe.kategorie_id === undefined ? null : await findeKategorie(eingabe.kategorie_id, u)

      if (vorher.kind === 'liste' && (text !== undefined || anhaengen !== undefined)) {
        throw new WerkzeugFehler('Das ist eine Checkliste – bitte punkte verwenden.')
      }
      if (vorher.kind === 'text' && punkte?.length) {
        throw new WerkzeugFehler('Das ist keine Checkliste – bitte text oder anhaengen verwenden.')
      }
      // Wer eine fremde Notiz auf „privat" stellt, nähme sie sich selbst weg.
      if (geteilt === false && vorher.createdBy !== u.userId) {
        throw new WerkzeugFehler('Nur wer die Notiz angelegt hat, kann sie wieder privat machen.')
      }

      if (text !== undefined || anhaengen !== undefined) {
        const wert =
          text !== undefined ? ersetzterText(vorher, text) : ergaenzterText(vorher, anhaengen ?? '')
        neu.body = wert.text
        neu.bodyRich = wert.rich
      }
      if (punkte?.length) {
        const { nichtGefunden, ...liste } = geaenderteListe(vorher, punkte)
        if (nichtGefunden.length > 0) {
          throw new WerkzeugFehler(`Diese Punkte stehen nicht auf der Liste: ${nichtGefunden.join('; ')}`)
        }
        Object.assign(neu, liste)
      }
      if (eingabe.titel !== undefined) neu.title = eingabe.titel
      if (kategorie) neu.categoryId = kategorie.id
      if (angeheftet !== undefined) neu.pinned = angeheftet
      if (geteilt !== undefined) neu.shared = geteilt
      if (eingabe.farbe !== undefined) neu.color = eingabe.farbe

      const aktionen = {
        hinzufuegen: 'Neu',
        abhaken: 'Erledigt',
        oeffnen: 'Wieder offen',
        entfernen: 'Entfernt',
      }
      const aenderungen = [
        ...zeilen(
          ['Titel', eingabe.titel],
          ['Neuer Text', text !== undefined && gekuerzt(neu.body)],
          ['Dazu', anhaengen && gekuerzt(neuerText(anhaengen).text)],
          ['Kategorie', kategorie?.name],
          ['Angeheftet', angeheftet !== undefined && (angeheftet ? 'Ja' : 'Nein')],
          ['Sichtbar', geteilt !== undefined && (geteilt ? 'für beide' : 'nur für mich')],
          ['Farbe', eingabe.farbe && NOTE_COLOR_LABELS[eingabe.farbe]],
        ),
        ...(punkte ?? []).map((punkt) => ({ name: aktionen[punkt.aktion], wert: punkt.text })),
      ]
      if (aenderungen.length === 0) {
        throw new WerkzeugFehler('Es steht keine Änderung im Auftrag.')
      }

      const pfad = `/api/notes/${vorher.id}`
      return {
        titel: `Notiz „${titelVon(vorher)}" ändern`,
        zeilen: aenderungen,
        async tue() {
          await u.ruf('PATCH', pfad, neu)
          return {
            ergebnis: { id: vorher.id },
            kennung: vorher.id,
            pfad: seiteVon(vorher.id, u),
            rueckgaengig: {
              schritte: [{ methode: 'PATCH', pfad, koerper: felder(vorher) }],
              unveraendert: {
                pfad: notizenPfad(u),
                feld: 'notes',
                wo: { id: vorher.id },
                felder: ['updatedAt'],
              },
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'notiz_loeschen',
    betrifft: ['notes'],
    beschreibung: 'Löscht eine Notiz. Sie lässt sich 30 Tage lang zurückholen.',
    eingabe: z.object({ id: kennung }),
    async bereite({ id }, u) {
      const notiz = await findeNotiz(id, u)
      return {
        titel: 'Notiz löschen',
        zeilen: zeilen(['Notiz', titelVon(notiz)]),
        async tue() {
          await u.ruf('DELETE', `/api/notes/${id}`)
          return {
            ergebnis: { geloescht: true },
            rueckgaengig: {
              schritte: [{ methode: 'POST', pfad: `/api/notes/${id}/wiederherstellen` }],
            },
          }
        },
      }
    },
  }),
]
