/**
 * Der Zugang zum Anbieter der KI: Schlüssel, Monatslimit und die Frage, ob der
 * Assistent gerade überhaupt antworten kann.
 */
import Anthropic, { APIError } from '@anthropic-ai/sdk'
import type { KiAus, KiAusGrund, KiFehlerArt, KiVerbrauch } from '@manager/shared'
import { eq, sql } from 'drizzle-orm'

import { db } from '../db/index.js'
import { kiEinstellungen, kiVerbrauch } from '../db/schema.js'
import { env } from '../env.js'
import { kostenVon, MODELL, monatInZuerich, prozentVon } from './kosten.js'
import { entschluesseln, verschluesseln } from './schluessel.js'

const ZEILE = 1
/** So lange gilt „abgeschaltet", ohne beim Anbieter nochmals nachzusehen. */
const NEU_PRUEFEN_MS = 60 * 60 * 1000

const GRUENDE: Record<KiAusGrund, string> = {
  schluessel: 'Es ist kein Zugang zum KI-Modell eingerichtet.',
  zugang: 'Der Zugang zum KI-Modell ist abgeschaltet oder abgelaufen.',
  guthaben:
    'Es ist kein Guthaben für das KI-Modell vorhanden, zum Beispiel weil es aufgebraucht ist oder das Claude-Abo geändert wurde.',
  limit: 'Das Ausgabenlimit beim Anbieter der KI ist erreicht.',
  modell: 'Das eingestellte KI-Modell gibt es beim Anbieter nicht mehr.',
}

/** Ein Fehler, dessen Text so in der App steht. */
export class KiFehler extends Error {
  readonly grund: KiFehlerArt
  readonly aus: KiAus | null

  constructor(message: string, grund: KiFehlerArt, aus: KiAus | null = null) {
    super(message)
    this.name = 'KiFehler'
    this.grund = grund
    this.aus = aus
  }
}

function alsAus(grund: KiAusGrund, meldung: string | null): KiAus {
  return { grund, text: GRUENDE[grund], meldung: meldung || null }
}

// ------------------------------------------------------------- Der Klient

type Fabrik = (schluessel: string) => Anthropic

// Adresse und Anmeldung stehen ausdrücklich da: Das SDK liesse sich sonst über
// Umgebungsvariablen woanders hinschicken – samt dem Schlüssel.
const echt: Fabrik = (schluessel) =>
  new Anthropic({
    apiKey: schluessel,
    authToken: null,
    baseURL: 'https://api.anthropic.com',
    maxRetries: 2,
  })

let fabrik: Fabrik = echt

/** Für die Tests: ein Anbieter, der auf dem eigenen Rechner antwortet. */
export function setzeFabrik(neu: Fabrik | null): void {
  fabrik = neu ?? echt
}

async function zeile() {
  const rows = await db.select().from(kiEinstellungen).where(eq(kiEinstellungen.id, ZEILE)).limit(1)
  return rows[0]
}

async function schreibe(werte: Partial<typeof kiEinstellungen.$inferInsert>): Promise<void> {
  const neu = { ...werte, updatedAt: new Date().toISOString() }
  await db
    .insert(kiEinstellungen)
    .values({ id: ZEILE, ...neu })
    .onConflictDoUpdate({ target: kiEinstellungen.id, set: neu })
}

const OHNE_GRUND = { ausGrund: null, ausMeldung: null, ausSeit: null }

/** Der Klient mit dem hinterlegten Schlüssel, oder null, wenn keiner da ist. */
export async function ladeKlient(): Promise<Anthropic | null> {
  const eintrag = (await zeile())?.schluessel
  const schluessel = eintrag ? entschluesseln(eintrag, env.SESSION_SECRET) : null
  return schluessel ? fabrik(schluessel) : null
}

/**
 * Einen neuen Schlüssel hinterlegen – aber erst, nachdem er sich beim Anbieter
 * bewährt hat. Ein vertippter Schlüssel soll dort auffallen, wo er eingegeben
 * wird, und nicht erst bei der nächsten Frage.
 */
export async function hinterlegeSchluessel(schluessel: string, userId: string): Promise<KiAus | null> {
  const aus = await pruefe(fabrik(schluessel))
  // Fehlendes Guthaben spricht nicht gegen den Schlüssel, nur gegen das Konto.
  if (aus?.grund === 'zugang') return aus
  await schreibe({
    schluessel: verschluesseln(schluessel, env.SESSION_SECRET),
    updatedBy: userId,
    ...(aus
      ? { ausGrund: aus.grund, ausMeldung: aus.meldung, ausSeit: new Date().toISOString() }
      : OHNE_GRUND),
  })
  return aus
}

export async function entferneSchluessel(userId: string): Promise<void> {
  await schreibe({ schluessel: null, updatedBy: userId, ...OHNE_GRUND })
}

// ------------------------------------------------------------- Abgeschaltet?

/**
 * Fehler, die sich nicht von selbst lösen: Der Assistent gilt dann als
 * abgeschaltet. null heisst „vorübergehend".
 */
export function deuteFehler(error: unknown): KiAusGrund | null {
  if (!(error instanceof APIError)) return null
  if (error.status === 401 || error.status === 403) return 'zugang'
  if (error.status === 402) return 'guthaben'
  if (error.status === 404) return 'modell'
  if (error.errorCode?.includes('spend_limit_reached')) return 'limit'
  // Für diese beiden gibt es keinen eigenen Code, nur den dokumentierten Text.
  if (/credit balance is too low/i.test(error.message)) return 'guthaben'
  if (/specified (workspace )?API usage limits/i.test(error.message)) return 'limit'
  return null
}

export async function merkeAus(grund: KiAusGrund, error: unknown): Promise<KiAus> {
  const text = error instanceof APIError ? (error.apiMessage ?? error.message) : String(error)
  const aus = alsAus(grund, text.slice(0, 300))
  await schreibe({ ausGrund: grund, ausMeldung: aus.meldung, ausSeit: new Date().toISOString() })
  return aus
}

export async function merkeAn(): Promise<void> {
  if ((await zeile())?.ausGrund) await schreibe(OHNE_GRUND)
}

/** Die kleinstmögliche Anfrage: Antwortet die KI? */
async function pruefe(klient: Anthropic): Promise<KiAus | null> {
  const reservation = await reserviere(2000)
  try {
    const antwort = await klient.beta.messages.create(
      {
        model: MODELL,
        max_tokens: 16,
        output_config: { effort: 'low' },
        messages: [{ role: 'user', content: 'Antworte nur mit OK.' }],
      },
      { signal: AbortSignal.timeout(15_000) },
    )
    await rechneAb(reservation, kostenVon(antwort.usage))
    return null
  } catch (error) {
    await rechneAb(reservation, error instanceof APIError && error.status ? 0 : null)
    const grund = deuteFehler(error)
    if (!grund) {
      throw new KiFehler(
        'Die KI ist gerade nicht erreichbar. Bitte in einem Moment nochmals versuchen.',
        'spaeter',
      )
    }
    const text = error instanceof APIError ? (error.apiMessage ?? error.message) : ''
    return alsAus(grund, text.slice(0, 300))
  }
}

/**
 * Warum der Assistent nicht antwortet, oder null, wenn er bereit ist.
 *
 * Eine gemerkte Störung wird stündlich und auf Wunsch neu geprüft: Wer sein
 * Guthaben auflädt, soll nicht auch noch hier etwas umstellen müssen.
 */
export async function ausOderNull(nochmals = false): Promise<KiAus | null> {
  const stand = await zeile()
  const klient = await ladeKlient()
  if (!klient) return alsAus('schluessel', null)
  if (!stand?.ausGrund) return null

  const seit = Date.parse(stand.ausSeit ?? '')
  if (nochmals || !(Date.now() - seit < NEU_PRUEFEN_MS)) {
    const aus = await pruefe(klient)
    await schreibe(
      aus
        ? { ausGrund: aus.grund, ausMeldung: aus.meldung, ausSeit: new Date().toISOString() }
        : OHNE_GRUND,
    )
    return aus
  }
  return alsAus(stand.ausGrund as KiAusGrund, stand.ausMeldung)
}

// ------------------------------------------------------------- Monatslimit

export interface Reservation {
  monat: string
  betrag: number
}

async function verbraucht(monat: string): Promise<number> {
  const rows = await db.select().from(kiVerbrauch).where(eq(kiVerbrauch.monat, monat)).limit(1)
  return rows[0]?.mikroDollar ?? 0
}

export async function verbrauch(): Promise<KiVerbrauch> {
  return { prozent: prozentVon(await verbraucht(monatInZuerich(new Date())), env.KI_LIMIT_MONAT) }
}

function buche(monat: string, betrag: number): void {
  db.insert(kiVerbrauch)
    .values({ monat, mikroDollar: Math.max(0, betrag) })
    .onConflictDoUpdate({
      target: kiVerbrauch.monat,
      set: { mikroDollar: sql`max(0, ${kiVerbrauch.mikroDollar} + ${betrag})` },
    })
    .run()
}

/**
 * Hält vor dem Aufruf die höchstmöglichen Kosten zurück. Abgerechnet wird
 * nachher das Wirkliche. Bricht ein Aufruf ab, bleibt die Reservation stehen:
 * Gezählt ist dann eher zu viel, aber die Grenze hält in jedem Fall.
 */
export async function reserviere(betrag: number): Promise<Reservation> {
  const monat = monatInZuerich(new Date())
  if ((await verbraucht(monat)) + betrag > env.KI_LIMIT_MONAT * 1e6) {
    throw new KiFehler(
      'Das Monatslimit für die KI ist erreicht. Im nächsten Monat geht es weiter.',
      'grenze',
    )
  }
  buche(monat, betrag)
  return { monat, betrag }
}

/** `kosten` null: unbekannt, die Reservation bleibt stehen. */
export async function rechneAb(reservation: Reservation, kosten: number | null): Promise<void> {
  if (kosten !== null) buche(reservation.monat, kosten - reservation.betrag)
}
