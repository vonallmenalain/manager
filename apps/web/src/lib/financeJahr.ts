import type {
  Donation,
  HealthInsuranceEntry,
  HealthInsuranceYearFigures,
  YearFigures,
} from '@manager/shared'

/** Was ein Finanzjahr zur Krankenkasse trägt – der Rest bleibt, wie er ist. */
interface JahrMitKrankenkasse {
  donations: Donation[]
  figures: YearFigures
  healthInsuranceEntries: HealthInsuranceEntry[]
  healthInsuranceYears: HealthInsuranceYearFigures[]
}

/**
 * Ein Finanzjahr mit allen Feldern der Krankenkasse – auch eines aus der Zeit
 * davor.
 *
 * Zwei Wege führen zu einem Jahr ohne diese Felder: der auf dem Gerät
 * aufbewahrte Stand (`offline/zwischenspeicher.ts`), der beim ersten Start
 * nach dem Update noch vom alten Server stammt, und ein Server, der das
 * Update noch nicht geholt hat. Beides dauert nur, bis der Server mit dem
 * neuen Stand antwortet – bis dahin soll das Fenster nicht auflaufen, sondern
 * schlicht keine Krankenkasse zeigen.
 *
 * Bewusst hier und nicht über eine neue `FASSUNG` des aufbewahrten Stands:
 * Die verwürfe alles, auch die Einkaufsliste, und wer die App danach zum
 * ersten Mal im Laden ohne Netz öffnet, stünde ohne da.
 *
 * Kann weg, wenn kein Stand von vor der Krankenkasse mehr aufbewahrt sein kann
 * – länger als 30 Tage hält ihn die App nicht – und der Server sie kennt.
 */
export function mitKrankenkasse<T extends JahrMitKrankenkasse>(jahr: T): T {
  const alt = jahr as Partial<JahrMitKrankenkasse> & Pick<T, 'donations' | 'figures'>
  if (alt.healthInsuranceYears && alt.healthInsuranceEntries) return jahr

  return {
    ...jahr,
    healthInsuranceEntries: alt.healthInsuranceEntries ?? [],
    healthInsuranceYears: alt.healthInsuranceYears ?? [],
    donations: jahr.donations.map((donation) => ({
      ...donation,
      healthInsuranceAppliedCents: donation.healthInsuranceAppliedCents ?? 0,
      healthInsuranceCredits: donation.healthInsuranceCredits ?? [],
    })),
    figures: {
      ...jahr.figures,
      healthInsuranceTotalCents: jahr.figures.healthInsuranceTotalCents ?? 0,
      healthInsuranceCreditTotalCents: jahr.figures.healthInsuranceCreditTotalCents ?? 0,
      healthInsuranceCreditAppliedCents: jahr.figures.healthInsuranceCreditAppliedCents ?? 0,
      healthInsuranceCreditOpenCents: jahr.figures.healthInsuranceCreditOpenCents ?? 0,
    },
  }
}
