import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { computeYear, type Donation } from '@manager/shared'

import { mitKrankenkasse } from './financeJahr.ts'

/** Was die Hilfe von einem Finanzjahr anschaut – das ganze steht in `api.ts`. */
type FinanceYear = ReturnType<typeof neu>

const zahlung: Donation = {
  id: 'z1',
  year: 2026,
  kind: 'zehnten',
  amountCents: 50_000,
  paidOn: '2026-03-01',
  coversMonths: [1],
  taxAppliedCents: 0,
  taxCredits: [],
  healthInsuranceAppliedCents: 0,
  healthInsuranceCredits: [],
  createdBy: 'alain',
  createdAt: '2026-03-01T10:00:00Z',
}

/** Ein Jahr, wie es der Server heute schickt. */
function neu() {
  return {
    year: 2026,
    entries: [],
    donations: [zahlung],
    taxEntries: [],
    taxYears: [],
    healthInsuranceEntries: [{ id: 'k1', year: 2026, label: 'Prämien', amountCents: 600_000 }],
    healthInsuranceYears: [
      {
        year: 2026,
        totalCents: 600_000,
        creditCents: 60_000,
        appliedCents: 0,
        openCents: 60_000,
        labels: ['Prämien'],
      },
    ],
    figures: computeYear([], [zahlung]),
  }
}

/** Dasselbe Jahr, wie es vor der Krankenkasse aufbewahrt wurde. */
function vorDerKrankenkasse(): FinanceYear {
  const { healthInsuranceEntries: _e, healthInsuranceYears: _y, ...jahr } = neu()
  const {
    healthInsuranceTotalCents: _t,
    healthInsuranceCreditTotalCents: _c,
    healthInsuranceCreditAppliedCents: _a,
    healthInsuranceCreditOpenCents: _o,
    ...figures
  } = jahr.figures
  const donations = jahr.donations.map(
    ({ healthInsuranceAppliedCents: _h, healthInsuranceCredits: _k, ...donation }) => donation,
  )
  return { ...jahr, donations, figures } as unknown as FinanceYear
}

describe('Finanzjahr von vor der Krankenkasse', () => {
  it('lässt ein Jahr mit Krankenkasse, wie es ist', () => {
    const jahr = neu()
    assert.equal(mitKrankenkasse(jahr), jahr)
  })

  it('ergänzt ein altes Jahr um eine leere Krankenkasse', () => {
    const jahr = mitKrankenkasse(vorDerKrankenkasse())

    assert.deepEqual(jahr.healthInsuranceEntries, [])
    assert.deepEqual(jahr.healthInsuranceYears, [])
    assert.equal(jahr.donations[0]?.healthInsuranceAppliedCents, 0)
    assert.deepEqual(jahr.donations[0]?.healthInsuranceCredits, [])
    assert.equal(jahr.figures.healthInsuranceTotalCents, 0)
    assert.equal(jahr.figures.healthInsuranceCreditAppliedCents, 0)
    assert.equal(jahr.figures.healthInsuranceCreditOpenCents, 0)
  })

  it('behält alles andere bei', () => {
    const alt = vorDerKrankenkasse()
    const jahr = mitKrankenkasse(alt)

    assert.equal(jahr.donations[0]?.amountCents, 50_000)
    assert.equal(jahr.figures.paidTithingCents, alt.figures.paidTithingCents)
  })
})
