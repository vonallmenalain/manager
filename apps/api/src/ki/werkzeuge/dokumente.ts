import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'

import {
  categoryLabel,
  DEFAULT_DOCUMENT_STATUS,
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_STATUSES,
  fileKindLabel,
  titleFromFilename,
  type Category,
  type DocumentDetail,
  type ManagedDocument,
  type PublicUser,
} from '@manager/shared'
import { and, eq, isNull } from 'drizzle-orm'

import { db } from '../../db/index.js'
import { documents, kiDateien, type KiDateiRow } from '../../db/schema.js'
import { intakeDocument } from '../../lib/document-intake.js'
import { findAnyDocument } from '../../lib/documents.js'
import { storeTemporarily } from '../../lib/storage.js'
import { originalPfad } from '../dateien.js'
import {
  findeKategorie,
  findePerson,
  kategorieFeld,
  ladeKategorien,
  ladePersonen,
} from './stammdaten.js'
import {
  chf,
  datum,
  franken,
  kennung,
  lesend,
  ohneUndefiniertes,
  rappen,
  schreibend,
  tag,
  verlangeAenderung,
  WerkzeugFehler,
  z,
  zeilen,
  type Umgebung,
  type Werkzeug,
} from './typen.js'

/** So viel vom erkannten Text kommt auf einmal. */
const TEXT_STUECK = 15_000

/** Wohin die Karte eines Dokuments führt. */
const seiteVon = (id: string, u: Umgebung): string =>
  u.bereich === 'docbase' ? `/${id}` : `/dokumente/${id}`

/** Nur Dokumente des eigenen Bereichs. Die anderen gibt es für den Assistenten nicht. */
async function verlangeDokument(id: string, papierkorb: boolean, u: Umgebung): Promise<void> {
  const row = await findAnyDocument(id)
  if (!row || row.bereich !== u.bereich) {
    throw new WerkzeugFehler('Dieses Dokument gibt es nicht.')
  }
  if (!papierkorb && row.deletedAt) {
    throw new WerkzeugFehler('Dieses Dokument liegt im Papierkorb. Zum Ändern zuerst zurückholen.')
  }
  if (papierkorb && !row.deletedAt) {
    throw new WerkzeugFehler('Dieses Dokument liegt nicht im Papierkorb.')
  }
}

async function holeDokument(id: string, u: Umgebung): Promise<DocumentDetail> {
  return (await u.ruf<{ document: DocumentDetail }>('GET', `/api/documents/${id}`)).document
}

/** Die Datei aus dem Gespräch, die „D1" heisst. */
export async function findeDatei(name: string, u: Umgebung): Promise<KiDateiRow> {
  const nr = Number(/^D?(\d+)$/i.exec(name)?.[1])
  const rows = await db
    .select()
    .from(kiDateien)
    .where(and(eq(kiDateien.gespraechId, u.gespraechId), eq(kiDateien.nr, nr || 0)))
    .limit(1)
  const datei = rows[0]
  if (!datei) throw new WerkzeugFehler(`Die Datei ${name} gibt es in diesem Gespräch nicht.`)
  return datei
}

export const dateiFeld = z.string().max(10).describe('Eine hochgeladene Datei, z.B. "D1".')

interface Zuordnung {
  kategorien: readonly Category[]
  /** Fehlt in der DocBase: Dort ist niemand zuständig, und es gibt nichts zu bezahlen. */
  personen: readonly PublicUser[] | null
}

async function ladeZuordnung(u: Umgebung): Promise<Zuordnung> {
  const [kategorien, personen] = await Promise.all([
    ladeKategorien(u),
    u.bereich === 'docbase' ? null : ladePersonen(u.ruf),
  ])
  return { kategorien, personen }
}

function zeige(dokument: ManagedDocument, { kategorien, personen }: Zuordnung) {
  return {
    id: dokument.id,
    titel: dokument.title,
    datum: dokument.docDate,
    ...(personen
      ? {
          absender: dokument.vendor,
          betrag_chf: dokument.amountCents === null ? null : dokument.amountCents / 100,
          faellig_am: dokument.dueDate,
          status: dokument.status,
          zustaendig:
            personen.find((person) => person.id === dokument.assignedTo)?.name ?? 'beide',
        }
      : {}),
    kategorie: categoryLabel(kategorien, dokument.categoryId),
    hochgeladen_am: dokument.uploadedAt.slice(0, 10),
    ...(dokument.notes ? { notiz: dokument.notes } : {}),
    ...(dokument.deletedAt ? { im_papierkorb: true } : {}),
    ...(dokument.snippet ? { fundstelle: dokument.snippet.text } : {}),
  }
}

const angaben = {
  titel: z.string().trim().min(1).max(200),
  kategorie_id: kategorieFeld,
  absender: z.string().trim().max(120).describe('Firma oder Amt, von dem das Dokument stammt.'),
  betrag_chf: chf,
  datum: datum.describe('Das Datum auf dem Dokument, JJJJ-MM-TT.'),
  faellig_am: datum,
  zustaendig_id: kennung.describe('id der zuständigen Person; weglassen oder null heisst beide.'),
  status: z
    .enum(DOCUMENT_STATUSES)
    .describe('pendent: es ist noch etwas zu tun, z.B. zu bezahlen. erledigt oder archiviert: sonst.'),
  notiz: z.string().trim().max(2000),
}

export const DOKUMENT_WERKZEUGE: Werkzeug[] = [
  lesend({
    name: 'dokumente_suchen',
    ort: 'Dokumente',
    beschreibung:
      'Sucht in der Ablage: Titel, Absender, Notiz und der erkannte Text jedes Dokuments. Neueste zuerst.',
    eingabe: z.object({
      suche: z
        .string()
        .max(100)
        .optional()
        .describe('Ein Wort oder Wortteil, das genau so vorkommt. Findet es nichts, ein anderes oder kürzeres versuchen.'),
      status: z.array(z.enum(DOCUMENT_STATUSES)).optional(),
      kategorie_id: kennung.optional(),
      zustaendig_id: kennung.optional().describe('id einer Person oder "beide".'),
      jahr: z.int().min(1900).max(2200).optional().describe('Jahr des Dokumentdatums.'),
      papierkorb: z.boolean().optional().describe('Nur Gelöschtes zeigen.'),
      anzahl: z.int().min(1).max(100).default(20),
      ab: z.int().min(0).default(0).describe('So viele überspringen, um weiterzublättern.'),
    }),
    async lies(eingabe, u) {
      const frage = new URLSearchParams({
        bereich: u.bereich,
        limit: String(eingabe.anzahl),
        offset: String(eingabe.ab),
        ...(eingabe.suche ? { q: eingabe.suche } : {}),
        ...(eingabe.status?.length ? { status: eingabe.status.join(',') } : {}),
        ...(eingabe.kategorie_id ? { categoryId: eingabe.kategorie_id } : {}),
        ...(eingabe.zustaendig_id ? { assignedTo: eingabe.zustaendig_id } : {}),
        ...(eingabe.jahr ? { year: String(eingabe.jahr) } : {}),
        ...(eingabe.papierkorb ? { deleted: 'nur' } : {}),
      })
      const [antwort, zuordnung] = await Promise.all([
        u.ruf<{ documents: ManagedDocument[]; total: number }>('GET', `/api/documents?${frage}`),
        ladeZuordnung(u),
      ])
      const summe = antwort.documents.reduce((bisher, d) => bisher + (d.amountCents ?? 0), 0)
      return {
        treffer_insgesamt: antwort.total,
        gezeigt: antwort.documents.length,
        ...(zuordnung.personen ? { summe_der_gezeigten_chf: summe / 100 } : {}),
        dokumente: antwort.documents.map((dokument) => zeige(dokument, zuordnung)),
      }
    },
  }),

  lesend({
    name: 'dokument_lesen',
    ort: 'Dokumente',
    beschreibung:
      'Ein Dokument mit seinem erkannten Text, QR-Codes (bei Rechnungen die Zahlungsangaben) und Verlauf.',
    eingabe: z.object({
      id: kennung,
      text_ab: z.int().min(0).default(0).describe('Ab diesem Zeichen weiterlesen.'),
    }),
    async lies({ id, text_ab }, u) {
      const row = await findAnyDocument(id)
      await verlangeDokument(id, Boolean(row?.deletedAt), u)
      const [dokument, zuordnung] = await Promise.all([holeDokument(id, u), ladeZuordnung(u)])
      const text = dokument.ocrText ?? ''
      return {
        ...zeige(dokument, zuordnung),
        dateiart: fileKindLabel(dokument.mimeType),
        text: text.slice(text_ab, text_ab + TEXT_STUECK),
        ...(text.length > text_ab + TEXT_STUECK ? { text_geht_weiter_ab: text_ab + TEXT_STUECK } : {}),
        ...(text
          ? {}
          : {
              hinweis:
                dokument.ocrStatus === 'pending' || dokument.ocrStatus === 'running'
                  ? 'Der Text wird gerade erkannt – später nochmals versuchen.'
                  : 'In diesem Dokument wurde kein Text erkannt.',
            }),
        qr_codes: (dokument.qrCodes ?? []).map((code) => code.text.slice(0, 1000)),
        verlauf: dokument.activity
          .slice(-10)
          .map(({ createdAt, userName, summary }) => `${createdAt.slice(0, 10)} ${userName}: ${summary}`),
      }
    },
  }),

  schreibend({
    name: 'dokument_ablegen',
    betrifft: ['documents'],
    beschreibung:
      'Legt eine im Gespräch hochgeladene Datei im Original in der Ablage ab. Lies die Angaben von der Datei ab; was nicht dasteht, weglassen.',
    eingabe: z.object({
      datei: dateiFeld,
      titel: angaben.titel
        .optional()
        .describe('Kurz und zum Wiederfinden, z.B. "Rechnung Zahnarzt Dezember 2026". Ohne Angabe der Dateiname.'),
      kategorie_id: angaben.kategorie_id.optional(),
      absender: angaben.absender.optional(),
      betrag_chf: angaben.betrag_chf.optional(),
      datum: angaben.datum.optional(),
      faellig_am: angaben.faellig_am.optional(),
      zustaendig_id: angaben.zustaendig_id.nullable().optional(),
      status: angaben.status.default(DEFAULT_DOCUMENT_STATUS),
      notiz: angaben.notiz.optional(),
      trotz_doppel: z
        .boolean()
        .optional()
        .describe('Nur wenn die Person dieselbe Datei ausdrücklich ein zweites Mal ablegen will.'),
    }),
    async bereite(eingabe, u) {
      const datei = await findeDatei(eingabe.datei, u)
      const [kategorie, person] = await Promise.all([
        findeKategorie(eingabe.kategorie_id, u),
        eingabe.zustaendig_id ? findePerson(eingabe.zustaendig_id, u.ruf) : null,
      ])

      if (!eingabe.trotz_doppel) {
        const gleiche = await db
          .select({ id: documents.id, title: documents.title })
          .from(documents)
          .where(
            and(
              eq(documents.sha256, datei.sha256),
              eq(documents.bereich, u.bereich),
              isNull(documents.deletedAt),
            ),
          )
          .limit(1)
        if (gleiche[0]) {
          throw new WerkzeugFehler(
            `Diese Datei liegt bereits als „${gleiche[0].title}" in der Ablage (id ${gleiche[0].id}).`,
          )
        }
      }

      const titel = eingabe.titel ?? titleFromFilename(datei.name)
      const betragCents = eingabe.betrag_chf === undefined ? null : rappen(eingabe.betrag_chf)
      return {
        titel: 'Dokument ablegen',
        zeilen: zeilen(
          ['Titel', titel],
          ['Datei', datei.name],
          ['Kategorie', kategorie.name],
          ['Absender', eingabe.absender],
          ['Datum', tag(eingabe.datum ?? u.heute)],
          ['Betrag', betragCents !== null && franken(betragCents)],
          ['Fällig am', eingabe.faellig_am && tag(eingabe.faellig_am)],
          ['Zuständig', person?.name],
          ['Status', eingabe.status && DOCUMENT_STATUS_LABELS[eingabe.status]],
          ['Notiz', eingabe.notiz],
        ),
        async tue() {
          const documentId = randomUUID()
          // Eine Kopie, kein Verschieben: Die KI darf die Datei im weiteren
          // Gespräch noch ansehen, und wer die Ablage zurücknimmt, soll sie
          // gleich nochmals anders ablegen können.
          const stored = await storeTemporarily(
            u.bereich,
            createReadStream(originalPfad(datei)),
            documentId,
          )
          await intakeDocument({
            bereich: u.bereich,
            documentId,
            stored,
            mimeType: datei.mimeType,
            filename: datei.name,
            title: titel,
            docDate: eingabe.datum ?? u.heute,
            categoryId: kategorie.id,
            assignedTo: person?.id ?? null,
            // In der DocBase gibt es das Feld nicht (docbase.ts), in der Datenbank schon.
            status: eingabe.status ?? DEFAULT_DOCUMENT_STATUS,
            userId: u.userId,
            vendor: eingabe.absender ?? null,
            amountCents: betragCents,
            dueDate: eingabe.faellig_am ?? null,
            notes: eingabe.notiz ?? null,
            activity: `„${titel}" über den KI Assistenten abgelegt`,
          })
          await db.update(kiDateien).set({ documentId }).where(eq(kiDateien.id, datei.id))
          return {
            ergebnis: { id: documentId, titel, kategorie: kategorie.name },
            kennung: documentId,
            pfad: seiteVon(documentId, u),
            rueckgaengig: {
              schritte: [{ methode: 'DELETE', pfad: `/api/documents/${documentId}` }],
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'dokument_aendern',
    betrifft: ['documents', 'document'],
    beschreibung:
      'Ändert Angaben eines abgelegten Dokuments, z.B. Status auf erledigt. Nur Angegebenes ändert sich; null leert ein Feld.',
    eingabe: z.object({
      id: kennung,
      titel: angaben.titel.optional(),
      kategorie_id: angaben.kategorie_id.nullable().optional(),
      absender: angaben.absender.nullable().optional(),
      betrag_chf: angaben.betrag_chf.nullable().optional(),
      datum: angaben.datum.optional(),
      faellig_am: angaben.faellig_am.nullable().optional(),
      zustaendig_id: angaben.zustaendig_id.nullable().optional(),
      status: angaben.status.optional(),
      notiz: angaben.notiz.nullable().optional(),
    }),
    async bereite(eingabe, u) {
      await verlangeDokument(eingabe.id, false, u)
      const vorher = await holeDokument(eingabe.id, u)
      const [kategorie, person] = await Promise.all([
        eingabe.kategorie_id === undefined ? null : findeKategorie(eingabe.kategorie_id, u),
        eingabe.zustaendig_id ? findePerson(eingabe.zustaendig_id, u.ruf) : null,
      ])
      const { betrag_chf: betrag } = eingabe
      const neu = ohneUndefiniertes({
        title: eingabe.titel,
        categoryId: kategorie ? kategorie.id : undefined,
        vendor: eingabe.absender,
        amountCents: typeof betrag === 'number' ? rappen(betrag) : betrag,
        docDate: eingabe.datum,
        dueDate: eingabe.faellig_am,
        assignedTo: eingabe.zustaendig_id,
        status: eingabe.status,
        notes: eingabe.notiz,
      })
      verlangeAenderung(neu)

      const leer = (wert: string | null | undefined) => (wert === null ? '–' : wert)
      const pfad = `/api/documents/${eingabe.id}`
      return {
        titel: `Dokument „${vorher.title}" ändern`,
        zeilen: zeilen(
          ['Titel', eingabe.titel],
          ['Kategorie', kategorie?.name],
          ['Absender', leer(eingabe.absender)],
          ['Betrag', typeof betrag === 'number' ? franken(rappen(betrag)) : leer(betrag)],
          ['Datum', eingabe.datum && tag(eingabe.datum)],
          ['Fällig am', eingabe.faellig_am ? tag(eingabe.faellig_am) : leer(eingabe.faellig_am)],
          ['Zuständig', eingabe.zustaendig_id === null ? 'beide' : person?.name],
          ['Status', eingabe.status && DOCUMENT_STATUS_LABELS[eingabe.status]],
          ['Notiz', leer(eingabe.notiz)],
        ),
        async tue() {
          await u.ruf('PATCH', pfad, neu)
          const namen = Object.keys(neu) as (keyof typeof neu)[]
          return {
            ergebnis: { id: eingabe.id },
            kennung: eingabe.id,
            pfad: seiteVon(eingabe.id, u),
            rueckgaengig: {
              schritte: [
                {
                  methode: 'PATCH',
                  pfad,
                  koerper: Object.fromEntries(namen.map((name) => [name, vorher[name]])),
                },
              ],
              unveraendert: { pfad, feld: 'document', felder: namen },
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'dokument_loeschen',
    betrifft: ['documents', 'document'],
    beschreibung: 'Legt ein Dokument in den Papierkorb. Dort bleibt es 30 Tage.',
    eingabe: z.object({ id: kennung }),
    async bereite({ id }, u) {
      await verlangeDokument(id, false, u)
      const dokument = await holeDokument(id, u)
      return {
        titel: 'Dokument in den Papierkorb legen',
        zeilen: zeilen(
          ['Titel', dokument.title],
          ['Datum', tag(dokument.docDate)],
          ['Absender', dokument.vendor],
        ),
        async tue() {
          await u.ruf('DELETE', `/api/documents/${id}`)
          return {
            ergebnis: { im_papierkorb: true },
            rueckgaengig: {
              schritte: [{ methode: 'POST', pfad: `/api/documents/${id}/wiederherstellen` }],
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'dokument_zurueckholen',
    betrifft: ['documents', 'document'],
    beschreibung: 'Holt ein Dokument aus dem Papierkorb zurück.',
    eingabe: z.object({ id: kennung }),
    async bereite({ id }, u) {
      await verlangeDokument(id, true, u)
      const dokument = await holeDokument(id, u)
      return {
        titel: 'Dokument zurückholen',
        zeilen: zeilen(['Titel', dokument.title], ['Datum', tag(dokument.docDate)]),
        async tue() {
          await u.ruf('POST', `/api/documents/${id}/wiederherstellen`)
          return {
            ergebnis: { id },
            kennung: id,
            pfad: seiteVon(id, u),
            rueckgaengig: { schritte: [{ methode: 'DELETE', pfad: `/api/documents/${id}` }] },
          }
        },
      }
    },
  }),
]
