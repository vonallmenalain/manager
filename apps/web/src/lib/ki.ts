import type { Bereich, KiAktion, KiDatei, KiEintrag, KiStand, KiZeile } from '@manager/shared'
import { KI_FRAGE_OHNE_TEXT } from '@manager/shared'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'

import { api, ApiRequestError } from './api'
import { dateiEinlesen } from './einlesen'
import { bilderFuerKi } from './kiBilder'
import {
  aendereSitzung,
  kiSitzung,
  mitAktion,
  neuerLauf,
  sitzungNach,
  standNach,
} from './kiSitzung'
import { istVerbindungsfehler } from './offline/verbindung'
import { beendeVorlesen } from './vorlesen'

/** Bewusst nicht unter den Abfragen, die offline aufbewahrt werden: Ohne Netz hilft die KI nicht. */
const STAND = ['ki'] as const

export function useKiStand(bereich: Bereich) {
  return useQuery({ queryKey: STAND, queryFn: () => api.kiStand(bereich) })
}

function aendereStand(queryClient: QueryClient, tue: (stand: KiStand) => KiStand): void {
  queryClient.setQueryData<KiStand>(STAND, (stand) => (stand ? tue(stand) : stand))
}

/** Was eine Aktion verändert hat, laden die anderen Seiten neu. */
function ladeBetroffenes(queryClient: QueryClient, aktion: KiAktion): void {
  if (aktion.status !== 'erledigt' && aktion.status !== 'zurueckgenommen') return
  for (const schluessel of aktion.betrifft) {
    void queryClient.invalidateQueries({ queryKey: [schluessel] })
  }
}

const warte = (ms: number): Promise<void> =>
  new Promise((fertig) => window.setTimeout(fertig, ms))

/** Nach einem Unterbruch: so lange warten, dann nochmals versuchen. */
const NOCHMALS_MS = [500, 1000, 2000, 4000, 8000, 15_000]

/**
 * Hört zu, bis die Antwort zu Ende ist.
 *
 * Die Antwort entsteht auf dem Server, ob jemand zuhört oder nicht. Reisst die
 * Verbindung ab – das Telefon war kurz in der Tasche –, schaltet sich die App
 * wieder dazu und bekommt alles nochmals von vorne.
 */
async function hoereZu(
  bereich: Bereich,
  queryClient: QueryClient,
  beginne: (beiZeile: (zeile: KiZeile) => void) => Promise<boolean>,
): Promise<void> {
  const vorher = queryClient.getQueryData<KiStand>(STAND)?.verlauf.length ?? 0
  let gehoert = false
  let zuEnde = false
  const beiZeile = (zeile: KiZeile): void => {
    gehoert = true
    if (zeile.art === 'fertig' || zeile.art === 'fehler') zuEnde = true
    aendereStand(queryClient, (stand) => standNach(stand, zeile))
    aendereSitzung(sitzungNach(kiSitzung(), zeile))
    if (zeile.art === 'aktion') ladeBetroffenes(queryClient, zeile.aktion)
  }

  try {
    await beginne(beiZeile)
  } catch (error) {
    if (!istVerbindungsfehler(error)) throw error
  }

  for (const pause of NOCHMALS_MS) {
    if (zuEnde) return
    await warte(pause)
    try {
      if (!(await api.kiLauf(bereich, beiZeile))) break
    } catch (error) {
      if (!istVerbindungsfehler(error)) throw error
      // Kam noch gar nichts an, ist das Gerät offline. Dann nicht lange zögern.
      if (!gehoert) throw error
      const { lauf } = kiSitzung()
      if (lauf) aendereSitzung({ lauf: { ...lauf, schritt: 'Verbindung unterbrochen, versucht es weiter' } })
    }
  }
  if (zuEnde) return

  // Der Server ist fertig, das Ende kam aber nie hier an. Es steht im Gespräch.
  const { frage = '' } = kiSitzung().lauf ?? {}
  const stand = await queryClient.fetchQuery({
    queryKey: STAND,
    queryFn: () => api.kiStand(bereich),
    staleTime: 0,
  })
  const angekommen = stand.laeuft || stand.verlauf.length > vorher
  aendereSitzung({
    lauf: null,
    ...(angekommen ? {} : { entwurf: frage, fehler: 'Die Verbindung wurde unterbrochen. Bitte nochmals senden.' }),
  })
  for (const aktion of stand.aktionen) ladeBetroffenes(queryClient, aktion)
}

function meldung(error: unknown): string {
  return error instanceof ApiRequestError ? error.message : 'Das hat nicht geklappt. Bitte nochmals versuchen.'
}

/**
 * Eine Frage stellen. Als Änderung und nicht als Abfrage: Solange eine läuft,
 * lädt die App keine neue Fassung von sich selbst (siehe `main.tsx`).
 */
export function useKiFrage(bereich: Bereich) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ frage, direkt }: { frage: string; direkt: boolean }) => {
      const dateien = queryClient.getQueryData<KiStand>(STAND)?.dateien ?? []
      beendeVorlesen()
      aendereSitzung({
        entwurf: '',
        fehler: '',
        lauf: neuerLauf(
          frage || KI_FRAGE_OHNE_TEXT,
          dateien.map(({ nr, name }) => ({ nr, name })),
        ),
      })
      await hoereZu(bereich, queryClient, (beiZeile) =>
        api.kiFrage(bereich, { frage, direkt }, beiZeile),
      )
    },
    onError: (error, { frage }) => {
      aendereSitzung({ lauf: null, entwurf: kiSitzung().entwurf || frage, fehler: meldung(error) })
      void queryClient.invalidateQueries({ queryKey: STAND })
    },
    // Offline soll es sofort scheitern und nicht warten, bis wieder Netz da ist.
    networkMode: 'always',
  })
}

/** Den Auftrag abholen, mit dem das Android-Widget die Seite geöffnet hat. */
export function useKiAuftrag() {
  return useMutation({
    mutationFn: api.kiAuftrag,
    onSuccess: (auftrag) => aendereSitzung({ auftrag, fehler: '' }),
    onError: (error) => aendereSitzung({ fehler: meldung(error) }),
    // Gleich nach dem Entsperren steht das Netz oft noch nicht.
    retry: (versuche, error) => versuche < 4 && istVerbindungsfehler(error),
  })
}

/** Sich zu einer Antwort dazuschalten, die schon läuft – nach dem Neuladen oder vom anderen Gerät. */
export function useKiZuhoeren(bereich: Bereich) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      hoereZu(bereich, queryClient, (beiZeile) => api.kiLauf(bereich, beiZeile)),
    onError: (error) => {
      aendereSitzung({ lauf: null, fehler: meldung(error) })
      void queryClient.invalidateQueries({ queryKey: STAND })
    },
    networkMode: 'always',
  })
}

export function useKiStopp(bereich: Bereich) {
  return useMutation({ mutationFn: () => api.kiStopp(bereich), networkMode: 'always' })
}

export function useKiNeu(bereich: Bereich) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.kiNeu(bereich),
    onSuccess: (stand) => {
      queryClient.setQueryData<KiStand>(STAND, stand)
      aendereSitzung({ lauf: null, fehler: '' })
    },
  })
}

/** „Nochmals versuchen", wenn der Assistent abgeschaltet ist. */
export function useKiPruefen(bereich: Bereich) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.kiPruefen(bereich),
    onSuccess: (stand) => queryClient.setQueryData<KiStand>(STAND, stand),
  })
}

export function useKiSchluessel(bereich: Bereich) {
  const queryClient = useQueryClient()
  return useMutation({
    /** Ohne Schlüssel wird der hinterlegte entfernt. */
    mutationFn: (schluessel: string | null) =>
      schluessel === null
        ? api.kiSchluesselEntfernen(bereich)
        : api.kiSchluessel(bereich, schluessel),
    onSuccess: (stand) => queryClient.setQueryData<KiStand>(STAND, stand),
  })
}

export type KiHandgriff = 'bestaetigen' | 'verwerfen' | 'rueckgaengig'

export function useKiAktion() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, was }: { id: string; was: KiHandgriff }) => api.kiAktion(id, was),
    onSuccess: ({ aktion }) => {
      aendereStand(queryClient, (stand) => mitAktion(stand, aktion))
      ladeBetroffenes(queryClient, aktion)
    },
  })
}

/** Eine Datei einlesen, für die KI aufbereiten und zur nächsten Frage legen. */
export function useKiDatei(bereich: Bereich) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (file: File) => {
      const gelesen = await dateiEinlesen(file)
      if (!gelesen.ok) throw new ApiRequestError(0, 'file_unreadable', gelesen.meldung)
      return api.kiDatei(bereich, gelesen.datei, await bilderFuerKi(gelesen.datei))
    },
    onSuccess: ({ datei }) =>
      aendereStand(queryClient, (stand) => ({ ...stand, dateien: [...stand.dateien, datei] })),
  })
}

export function useKiDateiWeg(bereich: Bereich) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (datei: KiDatei) => api.kiDateiWeg(bereich, datei.id),
    onMutate: (datei) =>
      aendereStand(queryClient, (stand) => ({
        ...stand,
        dateien: stand.dateien.filter((alte) => alte.id !== datei.id),
      })),
    onError: () => void queryClient.invalidateQueries({ queryKey: STAND }),
  })
}

/** Die Karten einer Antwort, in ihrer Reihenfolge. */
export function kartenVon(stand: KiStand, ids: KiEintrag['aktionen']): KiAktion[] {
  return stand.aktionen.filter((aktion) => ids.includes(aktion.id))
}
