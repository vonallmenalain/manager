import type {
  CreatePaymentInput,
  SaveHealthInsuranceInput,
  SaveMonthInput,
  SavePillar3aInput,
  SaveTaxesInput,
} from '@manager/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api, type FinanceYear } from './api'
import { mitAllenAbzuegen } from './financeJahr'

const KEY = 'finanzen'

export function useFinanceYear(year: number) {
  return useQuery({
    queryKey: [KEY, year],
    queryFn: () => api.getFinanceYear(year),
    // Auch ein aufbewahrtes Jahr von vor Krankenkasse oder Säule 3a – siehe dort.
    select: mitAllenAbzuegen,
  })
}

/**
 * Alle Änderungen liefern das ganze Jahr zurück – Einkommen, Zahlungen und
 * die gerechneten Zahlen hängen zusammen, und ein halb aktualisierter
 * Bildschirm wäre bei einer Abrechnung schlimmer als eine Zehntelsekunde
 * Wartezeit.
 */
function useFinanceMutation<TVariables>(
  mutationFn: (variables: TVariables) => Promise<FinanceYear>,
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: (data) => {
      queryClient.setQueryData([KEY, data.year], data)
    },
  })
}

export function useSaveTaxes(year: number) {
  return useFinanceMutation((input: SaveTaxesInput) => api.saveTaxes(year, input))
}

export function useSaveHealthInsurance(year: number) {
  return useFinanceMutation((input: SaveHealthInsuranceInput) =>
    api.saveHealthInsurance(year, input),
  )
}

export function useSavePillar3a(year: number) {
  return useFinanceMutation((input: SavePillar3aInput) => api.savePillar3a(year, input))
}

export function useSaveFinanceMonth(year: number) {
  return useFinanceMutation(({ month, input }: { month: number; input: SaveMonthInput }) =>
    api.saveFinanceMonth(year, month, input),
  )
}

export function useAddPayment(year: number) {
  return useFinanceMutation((payment: CreatePaymentInput) => api.addPayment(year, payment))
}

export function useDeleteDonation(year: number) {
  return useFinanceMutation((id: string) => api.deleteDonation(year, id))
}
