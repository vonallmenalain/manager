/**
 * Eine Frage beantworten: Die KI liest, ruft Werkzeuge auf, bekommt deren
 * Ergebnisse und schreibt am Schluss ihre Antwort.
 *
 * Das läuft hier und nicht im Browser. Wer „Leg diese vier Dokumente ab" sagt
 * und das Telefon einsteckt, soll danach vier abgelegte Dokumente haben – die
 * App hört nur zu, und wenn sie zurückkommt, hört sie wieder zu.
 */
import { randomUUID } from 'node:crypto'

import Anthropic, { APIError } from '@anthropic-ai/sdk'
import type {
  BetaContentBlock,
  BetaMessage,
  BetaToolResultBlockParam,
  BetaToolUseBlock,
} from '@anthropic-ai/sdk/resources/beta/messages'
import {
  KI_FRAGE_OHNE_TEXT,
  type Bereich,
  type KiEintrag,
  type KiFrageInput,
  type KiZeile,
} from '@manager/shared'
import { inArray } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'

import { db } from '../db/index.js'
import { kiDateien, type KiAktionRow, type KiDateiRow } from '../db/schema.js'
import {
  aktionenVon,
  fuehreGleichAus,
  nimmZurueck,
  schlageVor,
  toApiAktion,
  verwirf,
} from './aktionen.js'
import { ANLEITUNGEN } from './anleitung.js'
import {
  beschreibe,
  BILD_TOKENS,
  blockFuer,
  dateienVon,
  lesbarkeit,
  merkeTokens,
  pruefeUmfang,
} from './dateien.js'
import { fuerAnbieter, holeGespraech, speichere, type Gespraech, type Nachricht } from './gespraech.js'
import { kostenVon, MODELL, PREIS } from './kosten.js'
import { umgebungFuer, type Person, type Platz } from './umgebung.js'
import {
  beschreibungen,
  eingabeSchema,
  findeWerkzeug,
  WerkzeugFehler,
  z,
  type Beschreibung,
  type Umgebung,
} from './werkzeuge/index.js'
import { stammdaten } from './werkzeuge/stammdaten.js'
import {
  ausOderNull,
  deuteFehler,
  KiFehler,
  ladeKlient,
  merkeAn,
  merkeAus,
  rechneAb,
  reserviere,
  verbrauch,
} from './zugang.js'

const MAX_AUSGABE = 16_000
/** So oft darf die KI je Frage nachsehen oder etwas tun, danach muss sie antworten. */
const MAX_RUNDEN = 16
/** Das Gespräch mit allen Ergebnissen, ohne Dateien. */
const MAX_ZEICHEN = 500_000
/** Mehr aus einem einzelnen Werkzeug hilft der KI nicht, sondern kostet nur. */
const MAX_ERGEBNIS = 60_000
/** Alle PDF eines Gesprächs, etwa 40 Seiten. Was darüber hinausgeht, liest sie als Text. */
const MAX_PDF_TOKENS = 150_000
const ZEITLIMIT_MS = 5 * 60 * 1000

const UNTERBROCHEN = 'Die Antwort wurde unterbrochen.'

const RUECKGAENGIG = z.object({
  nr: z
    .string()
    .regex(/^V?\d+$/i)
    .describe('Nummer der Aktion, z.B. "V3".'),
})

/** Was bei jeder Frage gleich ist: wer der Assistent im Bereich ist und was er dort kann. */
function rolleIn(bereich: Bereich) {
  const anleitung = ANLEITUNGEN[bereich]
  const werkzeuge: Beschreibung[] = [
    ...beschreibungen(bereich),
    {
      name: 'rueckgaengig',
      description:
        'Zieht einen offenen Vorschlag zurück oder macht eine ausgeführte Aktion rückgängig. Wirkt sofort, ohne Bestätigung.',
      input_schema: eingabeSchema(RUECKGAENGIG),
    },
  ]
  return { anleitung, werkzeuge, zeichen: anleitung.length + JSON.stringify(werkzeuge).length }
}

const ROLLEN: Record<Bereich, ReturnType<typeof rolleIn>> = {
  manager: rolleIn('manager'),
  docbase: rolleIn('docbase'),
}

// -------------------------------------------------------------- Zuhören

export class Lauf {
  readonly #zeilen: KiZeile[] = []
  readonly #hoerer = new Set<(zeile: KiZeile | null) => void>()
  readonly #abbruch = new AbortController()
  readonly eintragId = randomUUID()
  /** Erfüllt, sobald nichts mehr geschieht. Scheitert nie. */
  ende: Promise<void> = Promise.resolve()

  get abbruch(): AbortSignal {
    return this.#abbruch.signal
  }

  sende(zeile: KiZeile): void {
    this.#zeilen.push(zeile)
    for (const hoerer of this.#hoerer) hoerer(zeile)
  }

  /** Alles von Anfang an, dann das Neue. `null` heisst: Es kommt nichts mehr. */
  hoere(hoerer: (zeile: KiZeile | null) => void): () => void {
    for (const zeile of this.#zeilen) hoerer(zeile)
    this.#hoerer.add(hoerer)
    return () => this.#hoerer.delete(hoerer)
  }

  schliesse(): void {
    for (const hoerer of this.#hoerer) hoerer(null)
    this.#hoerer.clear()
  }

  brichAb(): void {
    this.#abbruch.abort()
  }
}

const laeufe = new Map<string, Lauf>()

const kennungVon = ({ userId, bereich }: Platz): string => `${bereich}:${userId}`

export function laufVon(platz: Platz): Lauf | undefined {
  return laeufe.get(kennungVon(platz))
}

export function brichAlleAb(): void {
  for (const lauf of laeufe.values()) lauf.brichAb()
}

export interface Auftrag {
  app: FastifyInstance
  person: Person
  frage: Required<KiFrageInput>
}

/** Beginnt eine Antwort. Je Person und Bereich läuft höchstens eine. */
export function starteLauf(auftrag: Auftrag): Lauf | null {
  const kennung = kennungVon(auftrag.person)
  if (laeufe.has(kennung)) return null
  const lauf = new Lauf()
  laeufe.set(kennung, lauf)
  lauf.ende = beantworte(lauf, auftrag)
    .catch((error: unknown) => {
      // Nur, was auch die Fehlerbehandlung nicht mehr auffing, etwa eine volle Platte.
      auftrag.app.log.error({ err: error }, 'KI-Lauf abgestürzt')
    })
    .finally(() => {
      laeufe.delete(kennung)
      lauf.schliesse()
    })
  return lauf
}

// --------------------------------------------------------- Die Antwort

async function beantworte(lauf: Lauf, { app, person, frage }: Auftrag): Promise<void> {
  let eintrag: KiEintrag | null = null
  try {
    const aus = await ausOderNull()
    const klient = await ladeKlient()
    if (aus || !klient) throw new KiFehler(aus?.text ?? 'Kein Zugang zur KI.', 'aus', aus)

    const gespraech = await holeGespraech(person)
    let dateien = await dateienVon(gespraech.id)
    const neueIds = new Set(dateien.filter((datei) => !datei.frageId).map((datei) => datei.id))
    const text = frage.frage || KI_FRAGE_OHNE_TEXT
    const entwurf: KiEintrag = {
      id: lauf.eintragId,
      frage: text,
      dateien: dateien
        .filter((datei) => neueIds.has(datei.id))
        .map(({ nr, name }) => ({ nr, name })),
      antwort: '',
      nachgesehen: [],
      aktionen: [],
      fehler: UNTERBROCHEN,
      am: new Date().toISOString(),
    }
    lauf.sende({ art: 'frage', frage: text, dateien: entwurf.dateien })

    dateien = await zaehlePdf(klient, dateien, lauf.abbruch)
    await pruefeUmfang(dateien)

    const u = umgebungFuer(app, person, gespraech.id, frage.direkt)
    const nachrichten: Nachricht[] = [
      ...gespraech.nachrichten,
      {
        role: 'user',
        content: [
          { type: 'text', text: await stand(gespraech, person, frage.direkt, dateien, neueIds, u) },
          ...dateien
            .filter((datei) => neueIds.has(datei.id))
            .flatMap((datei) => [
              { type: 'text' as const, text: `D${datei.nr}:` },
              { type: 'ki_datei' as const, id: datei.id },
            ]),
          { type: 'text', text },
        ],
      },
    ]

    /** Hält fest, was bis hierhin geschehen ist – ab da gehört die Frage zum Gespräch. */
    const halteFest = async (): Promise<void> => {
      if (!eintrag && neueIds.size > 0) {
        await db
          .update(kiDateien)
          .set({ frageId: entwurf.id })
          .where(inArray(kiDateien.id, [...neueIds]))
      }
      eintrag = entwurf
      await speichere({
        id: gespraech.id,
        nachrichten,
        verlauf: [...gespraech.verlauf, entwurf],
      })
    }

    for (let runde = 0; ; runde++) {
      const antwort = await frageModell(klient, lauf, app, {
        rolle: ROLLEN[person.bereich],
        nachrichten,
        dateien,
        letzteRunde: runde >= MAX_RUNDEN,
      })
      const inhalt = bereinige(antwort.content)
      const aufrufe = inhalt.filter((block) => block.type === 'tool_use')
      entwurf.antwort = textAus(inhalt)

      if (antwort.stop_reason !== 'tool_use' || aufrufe.length === 0) {
        beurteileEnde(antwort, entwurf)
        // Ohne Text gibt es nichts zu behalten: Die Karten sagen dann alles.
        if (entwurf.antwort) nachrichten.push({ role: 'assistant', content: ohneAufrufe(inhalt) })
        entwurf.fehler = antwort.stop_reason === 'max_tokens' ? 'Die Antwort ist unvollständig.' : null
        await halteFest()
        break
      }

      const ergebnisse: BetaToolResultBlockParam[] = []
      for (const aufruf of aufrufe) {
        ergebnisse.push(await fuehreAus(aufruf, lauf, entwurf, app, u))
      }
      // Beides zusammen: Ein Aufruf ohne sein Ergebnis machte das Gespräch ungültig.
      nachrichten.push({ role: 'assistant', content: inhalt })
      nachrichten.push({ role: 'user', content: ergebnisse })
      await halteFest()
      lauf.abbruch.throwIfAborted()
    }

    lauf.sende({ art: 'fertig', eintrag: entwurf, verbrauch: await verbrauch() })
  } catch (error) {
    const fehler = await alsKiFehler(error, lauf.abbruch.aborted)
    if (fehler.grund === 'spaeter' || fehler.grund === 'datei') {
      app.log.error({ err: error }, 'KI-Frage fehlgeschlagen')
    }
    const festgehalten = eintrag as KiEintrag | null
    if (festgehalten) {
      festgehalten.fehler = fehler.message
      const gespraech = await holeGespraech(person)
      await speichere({
        ...gespraech,
        verlauf: gespraech.verlauf.map((alt) => (alt.id === festgehalten.id ? festgehalten : alt)),
      })
    }
    lauf.sende({
      art: 'fehler',
      fehler: fehler.message,
      grund: fehler.grund,
      aus: fehler.aus,
      verbrauch: await verbrauch(),
      eintrag: festgehalten,
    })
  }
}

/** Zählt neue PDF einmal beim Anbieter. Was zu lang oder geschützt ist, liest die KI als Text. */
async function zaehlePdf(
  klient: Anthropic,
  dateien: readonly KiDateiRow[],
  signal: AbortSignal,
): Promise<KiDateiRow[]> {
  let summe = dateien.reduce((bisher, datei) => bisher + Math.max(0, datei.tokens ?? 0), 0)
  const gezaehlt: KiDateiRow[] = []
  for (const datei of dateien) {
    if (lesbarkeit(datei) !== 'pdf' || datei.tokens !== null) {
      gezaehlt.push(datei)
      continue
    }
    let tokens: number | null
    try {
      const antwort = await klient.messages.countTokens(
        { model: MODELL, messages: [{ role: 'user', content: await blockFuer(datei) }] },
        { signal },
      )
      tokens = antwort.input_tokens
    } catch (error) {
      const abgelehnt = error instanceof APIError && [400, 413, 422].includes(error.status ?? 0)
      if (!abgelehnt || deuteFehler(error)) throw error
      tokens = null
    }
    if (tokens !== null && summe + tokens > MAX_PDF_TOKENS) tokens = null
    summe += tokens ?? 0
    gezaehlt.push(await merkeTokens(datei, tokens))
  }
  return gezaehlt
}

/** Was die KI zu jeder Frage wissen muss, sich aber von Frage zu Frage ändert. */
async function stand(
  gespraech: Gespraech,
  person: Person,
  direkt: boolean,
  dateien: readonly KiDateiRow[],
  neueIds: ReadonlySet<string>,
  u: Umgebung,
): Promise<string> {
  const zeilen = [
    `Jetzt: ${new Intl.DateTimeFormat('de-CH', {
      timeZone: 'Europe/Zurich',
      dateStyle: 'full',
      timeStyle: 'short',
    }).format(new Date())} (${u.heute})`,
    `Direkt ausführen: ${direkt ? 'ein' : 'aus'}`,
  ]

  const letzte = gespraech.verlauf.at(-1)
  if (!letzte) {
    // Die Kennung der Person braucht es nur, um im Haushalt etwas zuzuteilen.
    const wer = u.bereich === 'docbase' ? person.name : `${person.name} (${person.userId})`
    const was = u.bereich === 'docbase' ? 'Sammlung' : 'Haushalt'
    zeilen.push(`Es fragt: ${wer}`)
    zeilen.push(`${was}: ${JSON.stringify(await stammdaten(u))}`)
  } else {
    // Was die Person seither auf den Karten getan hat. Aus dem Gespräch allein
    // wüsste die KI nicht, ob ein Vorschlag bestätigt ist.
    const seither = (await aktionenVon(gespraech.id)).filter((row) => row.updatedAt > letzte.am)
    if (seither.length > 0) zeilen.push(`Stand der Aktionen: ${seither.map(standVon).join(', ')}`)
  }

  const neue = dateien.filter((datei) => neueIds.has(datei.id))
  if (neue.length > 0) zeilen.push(`Neue Dateien: ${neue.map(beschreibe).join('; ')}`)
  return `<stand>\n${zeilen.join('\n')}\n</stand>`
}

function standVon(row: KiAktionRow): string {
  const texte: Record<string, string> = {
    offen: 'noch nicht bestätigt',
    erledigt: `ausgeführt${row.kennung ? ` (id ${row.kennung})` : ''}`,
    verworfen: 'verworfen',
    fehler: 'gescheitert',
    zurueckgenommen: 'rückgängig gemacht',
  }
  return `V${row.nr} ${texte[row.status] ?? row.status}`
}

// ------------------------------------------------------- Der Anbieter

interface Anfrage {
  rolle: (typeof ROLLEN)[Bereich]
  nachrichten: readonly Nachricht[]
  dateien: readonly KiDateiRow[]
  letzteRunde: boolean
}

async function frageModell(
  klient: Anthropic,
  lauf: Lauf,
  app: FastifyInstance,
  { rolle, nachrichten, dateien, letzteRunde }: Anfrage,
): Promise<BetaMessage> {
  const zeichen = JSON.stringify(nachrichten).length
  if (zeichen > MAX_ZEICHEN) throw zuLang()

  const anfrage = {
    model: MODELL,
    max_tokens: MAX_AUSGABE,
    // Lehnt das Modell eine harmlose Frage aus Sicherheitsgründen ab, antwortet das empfohlene Ersatzmodell.
    betas: ['server-side-fallback-2026-07-01', 'thinking-binding-controls-2026-08-01'],
    fallbacks: 'default',
    // Ändert ein Update der App den Auftrag, läuft ein offenes Gespräch trotzdem weiter.
    thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
    output_config: { effort: 'medium' },
    cache_control: { type: 'ephemeral' },
    system: [{ type: 'text', text: rolle.anleitung, cache_control: { type: 'ephemeral' } }],
    tools: rolle.werkzeuge.map((werkzeug) => ({ ...werkzeug, eager_input_streaming: true })),
    ...(letzteRunde ? { tool_choice: { type: 'none' } } : {}),
    messages: await fuerAnbieter(nachrichten, dateien),
  } satisfies Parameters<Anthropic['beta']['messages']['stream']>[0]

  // Ein Token entspricht mindestens gut zwei Zeichen; die Zählung der PDF ist eine Schätzung.
  const tokens =
    (zeichen + rolle.zeichen) / 2.2 +
    dateien.reduce((summe, d) => summe + d.bilder * BILD_TOKENS + Math.max(0, d.tokens ?? 0) * 1.1, 0)
  const hoechstens = Math.ceil(tokens * PREIS.cacheSchreiben + MAX_AUSGABE * PREIS.ausgabe)

  for (let versuch = 1; ; versuch++) {
    const reservation = await reserviere(hoechstens)
    let kosten: number | null = null
    const zeitlimit = AbortSignal.timeout(ZEITLIMIT_MS)
    let amAnfang = true
    try {
      const strom = klient.beta.messages.stream(anfrage, {
        signal: AbortSignal.any([lauf.abbruch, zeitlimit]),
      })
      strom.on('text', (text) => {
        lauf.sende({ art: 'text', text, ...(amAnfang ? { neu: true } : {}) })
        amAnfang = false
      })
      const antwort = await strom.finalMessage()
      kosten = kostenVon(antwort.usage)
      app.log.info({ kosten, ende: antwort.stop_reason }, 'KI-Antwort')
      await merkeAn()
      // Beides heisst: angefangen und nicht fertig geworden. Ein zweiter Versuch genügt meistens.
      const halb = ['schema_enforcement_failed', 'server_timeout'].includes(antwort.stop_reason ?? '')
      if (halb && versuch === 1) continue
      return antwort
    } catch (error) {
      const abgelehnt = error instanceof APIError && error.status !== undefined
      // Abgelehnt, bevor etwas geschrieben wurde: Das kostet nichts.
      if (abgelehnt) kosten = 0
      if (lauf.abbruch.aborted || abgelehnt || versuch > 1) throw error
      if (zeitlimit.aborted) {
        throw new KiFehler(
          'Die Antwort hat zu lange gedauert. Bitte die Frage einfacher stellen oder aufteilen.',
          'spaeter',
        )
      }
      app.log.warn({ err: error }, 'Verbindung zur KI abgebrochen, zweiter Versuch')
    } finally {
      await rechneAb(reservation, kosten)
    }
  }
}

/** Angefangene Teile eines Modells, das von einem Ersatzmodell abgelöst wurde, gehen nicht zurück. */
function bereinige(inhalt: readonly BetaContentBlock[]): BetaContentBlock[] {
  const wechsel = inhalt.findLastIndex((block) => block.type === 'fallback')
  const angefangen = ['thinking', 'redacted_thinking', 'connector_text', 'tool_use']
  return inhalt.filter((block, index) => index >= wechsel || !angefangen.includes(block.type))
}

function ohneAufrufe(inhalt: readonly BetaContentBlock[]): BetaContentBlock[] {
  return inhalt.filter((block) => block.type !== 'tool_use')
}

function textAus(inhalt: readonly BetaContentBlock[]): string {
  return inhalt
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('')
    .trim()
}

/** Wirft, wenn die Antwort keine ist. */
function beurteileEnde(antwort: BetaMessage, entwurf: KiEintrag): void {
  if (antwort.stop_reason === 'refusal') {
    throw new KiFehler('Darauf kann ich nicht antworten. Bitte anders fragen.', 'spaeter')
  }
  if (antwort.stop_reason === 'model_context_window_exceeded') throw zuLang()
  if (!entwurf.antwort && entwurf.aktionen.length === 0) {
    throw new KiFehler('Es kam keine Antwort. Bitte nochmals versuchen.', 'spaeter')
  }
}

const zuLang = () =>
  new KiFehler('Das Gespräch ist zu lang geworden. Bitte ein neues beginnen.', 'neu')

async function alsKiFehler(error: unknown, abgebrochen: boolean): Promise<KiFehler> {
  if (error instanceof KiFehler) return error
  if (abgebrochen) return new KiFehler('Abgebrochen.', 'abgebrochen')
  const grund = deuteFehler(error)
  if (grund) {
    const aus = await merkeAus(grund, error)
    return new KiFehler(aus.text, 'aus', aus)
  }
  if (error instanceof APIError) {
    if (error.status === 413 || /prompt is too long/i.test(error.message)) return zuLang()
    if (error.status === 400 && /\b(pdf|image|document)\b/i.test(error.message)) {
      return new KiFehler(
        'Die KI kann eine Datei nicht lesen, vielleicht ist sie beschädigt. Mach davon einen Screenshot und lade diesen hoch.',
        'datei',
      )
    }
  }
  return new KiFehler(
    'Die KI ist gerade nicht erreichbar oder überlastet. Bitte in einem Moment nochmals versuchen.',
    'spaeter',
  )
}

// ---------------------------------------------------------- Werkzeuge

async function fuehreAus(
  aufruf: BetaToolUseBlock,
  lauf: Lauf,
  entwurf: KiEintrag,
  app: FastifyInstance,
  u: Umgebung,
): Promise<BetaToolResultBlockParam> {
  const ergebnis = (inhalt: unknown): BetaToolResultBlockParam => ({
    type: 'tool_result',
    tool_use_id: aufruf.id,
    content: JSON.stringify(inhalt),
  })
  try {
    if (lauf.abbruch.aborted) throw new WerkzeugFehler('Die Person hat abgebrochen.')
    return ergebnis(await rufeWerkzeug(aufruf, lauf, entwurf, u))
  } catch (error) {
    if (!(error instanceof WerkzeugFehler)) {
      app.log.error({ err: error, werkzeug: aufruf.name }, 'Werkzeug der KI gescheitert')
    }
    const fehler = error instanceof WerkzeugFehler ? error.message : 'Unerwarteter Fehler in der App.'
    return { ...ergebnis({ fehler }), is_error: true }
  }
}

/** Die Eingabe kommt von der KI und wird geprüft wie jede andere von aussen. */
function lies<S extends z.ZodType>(schema: S, eingabe: unknown): z.output<S> {
  const gelesen = schema.safeParse(eingabe)
  if (!gelesen.success) throw new WerkzeugFehler(`Ungültige Eingabe. ${z.prettifyError(gelesen.error)}`)
  return gelesen.data
}

async function rufeWerkzeug(
  aufruf: BetaToolUseBlock,
  lauf: Lauf,
  entwurf: KiEintrag,
  u: Umgebung,
): Promise<unknown> {
  if (aufruf.name === 'rueckgaengig') {
    return zieheZurueck(lies(RUECKGAENGIG, aufruf.input).nr, lauf, u)
  }

  const werkzeug = findeWerkzeug(aufruf.name, u.bereich)
  if (!werkzeug) throw new WerkzeugFehler('Dieses Werkzeug gibt es nicht.')
  const eingabe = lies(werkzeug.eingabe, aufruf.input) as never

  if (werkzeug.art === 'lesen') {
    lauf.sende({ art: 'schritt', text: `Sieht nach: ${werkzeug.ort}` })
    if (!entwurf.nachgesehen.includes(werkzeug.ort)) entwurf.nachgesehen.push(werkzeug.ort)
    const daten = await werkzeug.lies(eingabe, u)
    if (JSON.stringify(daten).length > MAX_ERGEBNIS) {
      throw new WerkzeugFehler('Das ergibt zu viele Daten. Bitte genauer eingrenzen.')
    }
    return daten
  }

  const gleich = u.ausfuehren && !werkzeug.heikel
  const plan = await werkzeug.bereite(eingabe, { ...u, ausfuehren: gleich })
  lauf.sende({ art: 'schritt', text: `${gleich ? 'Erledigt' : 'Bereitet vor'}: ${plan.titel}` })
  const vorschlag = await schlageVor(werkzeug, aufruf.input, plan, u.gespraechId)
  entwurf.aktionen.push(vorschlag.id)

  if (!gleich) {
    lauf.sende({ art: 'aktion', aktion: toApiAktion(vorschlag) })
    return {
      aktion: `V${vorschlag.nr}`,
      status: 'nur vorgeschlagen, wartet auf die Bestätigung der Person',
      ...(werkzeug.heikel ? { grund: 'Lässt sich nicht zurücknehmen und braucht immer eine Bestätigung.' } : {}),
    }
  }

  try {
    const { row, getan } = await fuehreGleichAus(vorschlag.id, plan, u)
    lauf.sende({ art: 'aktion', aktion: toApiAktion(row) })
    return { aktion: `V${row.nr}`, status: 'ausgeführt', ...getan.ergebnis }
  } catch (error) {
    const gescheitert = (await aktionenVon(u.gespraechId)).find((row) => row.id === vorschlag.id)
    if (gescheitert) lauf.sende({ art: 'aktion', aktion: toApiAktion(gescheitert) })
    throw error
  }
}

async function zieheZurueck(nr: string, lauf: Lauf, u: Umgebung): Promise<unknown> {
  const nummer = Number(nr.replace(/\D/g, ''))
  const row = (await aktionenVon(u.gespraechId)).find((aktion) => aktion.nr === nummer)
  if (!row) throw new WerkzeugFehler(`Eine Aktion V${nummer} gibt es nicht.`)
  const danach = row.status === 'offen' ? await verwirf(row.id) : await nimmZurueck(row.id, u.ruf)
  lauf.sende({ art: 'aktion', aktion: toApiAktion(danach) })
  return {
    aktion: `V${nummer}`,
    status: danach.status === 'verworfen' ? 'Vorschlag zurückgezogen' : 'rückgängig gemacht',
  }
}
