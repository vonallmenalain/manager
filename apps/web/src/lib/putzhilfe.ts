import type {
  AbschlussInput,
  AngestellteInput,
  Arbeitgeber,
  EinsatzInput,
  JahrInput,
  PutzhilfeAblage,
  PutzhilfeDaten,
  SaetzeInput,
} from '@manager/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api } from './api'

export const PUTZHILFE_KEY = ['putzhilfe'] as const

export function usePutzhilfe() {
  return useQuery({
    queryKey: PUTZHILFE_KEY,
    queryFn: () => api.getPutzhilfe(),
  })
}

/**
 * Jede Änderung liefert den ganzen Bereich zurück – wie bei der Hypothek.
 * Ein einzelner Einsatz verschiebt den Lohn des Monats, die Jahressumme, die
 * Rückstellung und die Hinweise zugleich.
 */
function usePutzhilfeMutation<TVariables>(
  mutationFn: (variables: TVariables) => Promise<PutzhilfeDaten>,
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: (data) => {
      queryClient.setQueryData(PUTZHILFE_KEY, data)
    },
  })
}

/** Wie oben, für alles, was ein Dokument ablegt – dann liegt es auch in der Ablage neu. */
function useAblageMutation<TVariables>(
  mutationFn: (variables: TVariables) => Promise<PutzhilfeAblage>,
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: (data) => {
      queryClient.setQueryData(PUTZHILFE_KEY, data.daten)
      void queryClient.invalidateQueries({ queryKey: ['documents'] })
      void queryClient.invalidateQueries({ queryKey: ['categories'] })
    },
  })
}

export function useSaveArbeitgeber() {
  return usePutzhilfeMutation((arbeitgeber: Arbeitgeber) => api.savePutzhilfeArbeitgeber(arbeitgeber))
}

export function useSaveAngestellte() {
  return usePutzhilfeMutation(({ id, input }: { id: string | null; input: AngestellteInput }) =>
    id === null ? api.addPutzhilfeAngestellte(input) : api.updatePutzhilfeAngestellte(id, input),
  )
}

export function useDeleteAngestellte() {
  return usePutzhilfeMutation((id: string) => api.deletePutzhilfeAngestellte(id))
}

export function useAblegeVertrag() {
  return useAblageMutation((id: string) => api.ablegePutzhilfeVertrag(id))
}

export function useSaveSaetze() {
  return usePutzhilfeMutation(({ year, saetze }: { year: number; saetze: SaetzeInput }) =>
    api.savePutzhilfeSaetze(year, saetze),
  )
}

export function useDeleteSaetze() {
  return usePutzhilfeMutation((year: number) => api.deletePutzhilfeSaetze(year))
}

export function useSaveEinsatz() {
  return usePutzhilfeMutation(({ id, input }: { id: string | null; input: EinsatzInput }) =>
    id === null ? api.addPutzhilfeEinsatz(input) : api.updatePutzhilfeEinsatz(id, input),
  )
}

export function useDeleteEinsatz() {
  return usePutzhilfeMutation((id: string) => api.deletePutzhilfeEinsatz(id))
}

export function useSchliesseMonat() {
  return useAblageMutation((input: AbschlussInput) => api.schliessePutzhilfeMonat(input))
}

export function useOeffneMonat() {
  return usePutzhilfeMutation((id: string) => api.oeffnePutzhilfeMonat(id))
}

export function useSaveBezahlt() {
  return usePutzhilfeMutation(({ id, bezahltAm }: { id: string; bezahltAm: string | null }) =>
    api.savePutzhilfeBezahlt(id, { bezahltAm }),
  )
}

export function useSaveJahr() {
  return usePutzhilfeMutation(({ year, input }: { year: number; input: JahrInput }) =>
    api.savePutzhilfeJahr(year, input),
  )
}

export function useAblegeJahr() {
  return useAblageMutation(({ year, angestellteId }: { year: number; angestellteId: string }) =>
    api.ablegePutzhilfeJahr(year, angestellteId),
  )
}
