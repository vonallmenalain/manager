import type { ApiError, Bereich } from '@manager/shared'
import type { FastifyInstance } from 'fastify'

import { SESSION_COOKIE } from '../auth/session.js'
import { WerkzeugFehler, type Ruf, type Umgebung } from './werkzeuge/typen.js'

/** Wem ein Gespräch gehört und in welcher App es geführt wird. */
export interface Platz {
  userId: string
  bereich: Bereich
}

/** Wer fragt, wo, und mit welcher Sitzung. */
export interface Person extends Platz {
  name: string
  sitzung: string
}

/**
 * Ruft die eigenen Routen auf, ohne Umweg über das Netz, mit der Sitzung der
 * Person. Damit gelten für den Assistenten dieselben Rechte und Prüfungen wie
 * für jemanden, der in der App tippt – es gibt keine zweite Tür zu den Daten.
 */
function rufer(app: FastifyInstance, sitzung: string): Ruf {
  return async <T>(methode: Parameters<Ruf>[0], pfad: string, koerper?: unknown): Promise<T> => {
    const antwort = await app.inject({
      method: methode,
      url: pfad,
      cookies: { [SESSION_COOKIE]: sitzung },
      ...(koerper === undefined ? {} : { payload: koerper as object }),
    })
    const inhalt = antwort.body ? (antwort.json() as unknown) : null
    if (antwort.statusCode < 400) return inhalt as T

    const fehler = (inhalt as Partial<ApiError> | null)?.error
    const felder = Object.values(fehler?.fields ?? {})
    throw new WerkzeugFehler(
      [fehler?.message ?? 'Das hat nicht geklappt.', ...felder].join(' '),
      antwort.statusCode,
    )
  }
}

/** Der heutige Tag in der Schweiz – der Server läuft in Weltzeit. */
export function heute(zeit = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' }).format(zeit)
}

export function umgebungFuer(
  app: FastifyInstance,
  person: Person,
  gespraechId: string,
  ausfuehren: boolean,
): Umgebung {
  return {
    userId: person.userId,
    bereich: person.bereich,
    gespraechId,
    heute: heute(),
    ruf: rufer(app, person.sitzung),
    ausfuehren,
  }
}
