/**
 * Die Werkzeuge des Assistenten in der DocBase: Dokumente, Notizen und
 * Kategorien der Sammlung, sonst nichts.
 *
 * Es sind dieselben wie im Haushalt – welche Sammlung sie vor sich haben, sagt
 * ihnen `Umgebung.bereich`. Hier fallen nur die Felder weg, die es in einer
 * Fachsammlung nicht gibt: Status, Betrag, Zuständigkeit, „für beide
 * sichtbar". Ein Feld, das die KI nicht kennt, füllt sie auch nicht aus.
 */
import { DOKUMENT_WERKZEUGE } from './dokumente.js'
import { NOTIZ_WERKZEUGE } from './notizen.js'
import { STAMMDATEN_WERKZEUGE } from './stammdaten.js'
import { z, type Werkzeug } from './typen.js'

interface Anpassung {
  ohne?: readonly string[]
  beschreibung?: string
}

const NUR_HAUSHALT = ['absender', 'betrag_chf', 'faellig_am', 'zustaendig_id', 'status']

const ANPASSUNGEN: Record<string, Anpassung> = {
  dokumente_suchen: {
    ohne: ['status', 'zustaendig_id'],
    beschreibung:
      'Sucht in den Dokumenten der Sammlung: Titel, Notiz und der erkannte Text. Neueste zuerst. Eigene Notizen findet notizen_suchen.',
  },
  dokument_lesen: {
    beschreibung: 'Ein Dokument der Sammlung mit seinem erkannten Text und Verlauf.',
  },
  dokument_ablegen: {
    ohne: NUR_HAUSHALT,
    beschreibung:
      'Legt eine im Gespräch hochgeladene Datei im Original in der Sammlung ab. Lies die Angaben von der Datei ab; was nicht dasteht, weglassen.',
  },
  dokument_aendern: {
    ohne: NUR_HAUSHALT,
    beschreibung:
      'Ändert Titel, Datum, Kategorie oder Notiz eines Dokuments. Nur Angegebenes ändert sich; null leert ein Feld.',
  },
  notiz_anlegen: {
    ohne: ['fuer_beide_sichtbar'],
    beschreibung: 'Erfasst eine neue Notiz: entweder mit text oder als Checkliste mit punkte.',
  },
  notiz_aendern: { ohne: ['fuer_beide_sichtbar'] },
  stammdaten_lesen: {
    beschreibung:
      'Alle Kategorien der Sammlung mit ihrer id. Steht schon bei der ersten Frage; nur nötig, wenn sich seither etwas geändert hat.',
  },
}

function angepasst(werkzeug: Werkzeug): Werkzeug {
  const { ohne = [], beschreibung = werkzeug.beschreibung } = ANPASSUNGEN[werkzeug.name] ?? {}
  // omit wirft, wenn es ein Feld nicht gibt – eine Umbenennung fällt so beim Start auf.
  const eingabe = (werkzeug.eingabe as z.ZodObject).omit(
    Object.fromEntries(ohne.map((name) => [name, true as const])),
  )
  return { ...werkzeug, beschreibung, eingabe }
}

export const DOCBASE_WERKZEUGE: readonly Werkzeug[] = [
  ...NOTIZ_WERKZEUGE,
  ...DOKUMENT_WERKZEUGE,
  ...STAMMDATEN_WERKZEUGE,
].map(angepasst)
