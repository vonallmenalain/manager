import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { computeYear, type Donation } from '@manager/shared'

import { mitAllenAbzuegen } from './financeJahr.ts'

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
  pillar3aAppliedCents: 0,
  pillar3aCredits: [],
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
    pillar3aEntries: [{ id: 's1', year: 2026, label: 'Einzahlung', amountCents: 700_000 }],
    pillar3aYears: [
      {
        year: 2026,
        totalCents: 700_000,
        creditCents: 70_000,
        appliedCents: 0,
        openCents: 70_000,
        labels: ['Einzahlung'],
      },
    ],
    figures: computeYear([], [zahlung]),
  }
}

/** Dasselbe Jahr, wie es vor der Säule 3a aufbewahrt wurde – mit Krankenkasse. */
function vorDerSaeule3a(): FinanceYear {
  const { pillar3aEntries: _e, pillar3aYears: _y, ...jahr } = neu()
  const {
    pillar3aTotalCents: _t,
    pillar3aCreditTotalCents: _c,
    pillar3aCreditAppliedCents: _a,
    pillar3aCreditOpenCents: _o,
    ...figures
  } = jahr.figures
  const donations = jahr.donations.map(
    ({ pillar3aAppliedCents: _h, pillar3aCredits: _k, ...donation }) => donation,
  )
  return { ...jahr, donations, figures } as unknown as FinanceYear
}

/** Dasselbe Jahr, wie es vor der Krankenkasse aufbewahrt wurde – ohne beide. */
function vorDerKrankenkasse(): FinanceYear {
  const { healthInsuranceEntries: _e, healthInsuranceYears: _y, ...jahr } = vorDerSaeule3a()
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

describe('Finanzjahr von vor Krankenkasse und Säule 3a', () => {
  it('lässt ein Jahr mit allen Abzügen, wie es ist', () => {
    const jahr = neu()
    assert.equal(mitAllenAbzuegen(jahr), jahr)
  })

  it('ergänzt ein altes Jahr um eine leere Krankenkasse und Säule 3a', () => {
    const jahr = mitAllenAbzuegen(vorDerKrankenkasse())

    assert.deepEqual(jahr.healthInsuranceEntries, [])
    assert.deepEqual(jahr.healthInsuranceYears, [])
    assert.equal(jahr.donations[0]?.healthInsuranceAppliedCents, 0)
    assert.deepEqual(jahr.donations[0]?.healthInsuranceCredits, [])
    assert.equal(jahr.figures.healthInsuranceTotalCents, 0)
    assert.equal(jahr.figures.healthInsuranceCreditAppliedCents, 0)
    assert.equal(jahr.figures.healthInsuranceCreditOpenCents, 0)
    assert.deepEqual(jahr.pillar3aEntries, [])
    assert.deepEqual(jahr.pillar3aYears, [])
    assert.equal(jahr.donations[0]?.pillar3aAppliedCents, 0)
    assert.equal(jahr.figures.pillar3aCreditOpenCents, 0)
  })

  it('ergänzt nur die Säule 3a, wenn die Krankenkasse schon da ist', () => {
    const jahr = mitAllenAbzuegen(vorDerSaeule3a())

    assert.equal(jahr.healthInsuranceEntries[0]?.label, 'Prämien')
    assert.equal(jahr.healthInsuranceYears[0]?.openCents, 60_000)
    assert.deepEqual(jahr.pillar3aEntries, [])
    assert.deepEqual(jahr.pillar3aYears, [])
    assert.equal(jahr.donations[0]?.pillar3aAppliedCents, 0)
    assert.deepEqual(jahr.donations[0]?.pillar3aCredits, [])
    assert.equal(jahr.figures.pillar3aTotalCents, 0)
    assert.equal(jahr.figures.pillar3aCreditTotalCents, 0)
    assert.equal(jahr.figures.pillar3aCreditAppliedCents, 0)
    assert.equal(jahr.figures.pillar3aCreditOpenCents, 0)
  })

  it('behält alles andere bei', () => {
    const alt = vorDerKrankenkasse()
    const jahr = mitAllenAbzuegen(alt)

    assert.equal(jahr.donations[0]?.amountCents, 50_000)
    assert.equal(jahr.figures.paidTithingCents, alt.figures.paidTithingCents)
  })
})
