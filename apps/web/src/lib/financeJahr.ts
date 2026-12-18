import type {
  Donation,
  HealthInsuranceEntry,
  HealthInsuranceYearFigures,
  Pillar3aEntry,
  Pillar3aYearFigures,
  YearFigures,
} from '@manager/shared'

/** Was ein Finanzjahr zu Krankenkasse und Säule 3a trägt – der Rest bleibt, wie er ist. */
interface JahrMitAbzuegen {
  donations: Donation[]
  figures: YearFigures
  healthInsuranceEntries: HealthInsuranceEntry[]
  healthInsuranceYears: HealthInsuranceYearFigures[]
  pillar3aEntries: Pillar3aEntry[]
  pillar3aYears: Pillar3aYearFigures[]
}

/**
 * Ein Finanzjahr mit allen Feldern der Krankenkasse und der Säule 3a – auch
 * eines aus der Zeit davor.
 *
 * Zwei Wege führen zu einem Jahr ohne diese Felder: der auf dem Gerät
 * aufbewahrte Stand (`offline/zwischenspeicher.ts`), der beim ersten Start
 * nach dem Update noch vom alten Server stammt, und ein Server, der das
 * Update noch nicht geholt hat. Beides dauert nur, bis der Server mit dem
 * neuen Stand antwortet – bis dahin soll das Fenster nicht auflaufen, sondern
 * schlicht keinen solchen Abzug zeigen. Jeder Abzug wird für sich ergänzt: Ein
 * Stand kann die Krankenkasse schon kennen, die Säule 3a aber noch nicht.
 *
 * Bewusst hier und nicht über eine neue `FASSUNG` des aufbewahrten Stands:
 * Die verwürfe alles, auch die Einkaufsliste, und wer die App danach zum
 * ersten Mal im Laden ohne Netz öffnet, stünde ohne da.
 *
 * Kann weg, wenn kein Stand von vor der Säule 3a mehr aufbewahrt sein kann –
 * länger als 30 Tage hält ihn die App nicht – und der Server sie kennt.
 */
export function mitAllenAbzuegen<T extends JahrMitAbzuegen>(jahr: T): T {
  const alt = jahr as Partial<JahrMitAbzuegen> & Pick<T, 'donations' | 'figures'>
  if (
    alt.healthInsuranceYears &&
    alt.healthInsuranceEntries &&
    alt.pillar3aYears &&
    alt.pillar3aEntries
  ) {
    return jahr
  }

  const zahlen: Partial<YearFigures> = jahr.figures
  return {
    ...jahr,
    healthInsuranceEntries: alt.healthInsuranceEntries ?? [],
    healthInsuranceYears: alt.healthInsuranceYears ?? [],
    pillar3aEntries: alt.pillar3aEntries ?? [],
    pillar3aYears: alt.pillar3aYears ?? [],
    donations: jahr.donations.map((donation) => {
      const zahlung: Partial<Donation> = donation
      return {
        ...donation,
        healthInsuranceAppliedCents: zahlung.healthInsuranceAppliedCents ?? 0,
        healthInsuranceCredits: zahlung.healthInsuranceCredits ?? [],
        pillar3aAppliedCents: zahlung.pillar3aAppliedCents ?? 0,
        pillar3aCredits: zahlung.pillar3aCredits ?? [],
      }
    }),
    figures: {
      ...jahr.figures,
      healthInsuranceTotalCents: zahlen.healthInsuranceTotalCents ?? 0,
      healthInsuranceCreditTotalCents: zahlen.healthInsuranceCreditTotalCents ?? 0,
      healthInsuranceCreditAppliedCents: zahlen.healthInsuranceCreditAppliedCents ?? 0,
      healthInsuranceCreditOpenCents: zahlen.healthInsuranceCreditOpenCents ?? 0,
      pillar3aTotalCents: zahlen.pillar3aTotalCents ?? 0,
      pillar3aCreditTotalCents: zahlen.pillar3aCreditTotalCents ?? 0,
      pillar3aCreditAppliedCents: zahlen.pillar3aCreditAppliedCents ?? 0,
      pillar3aCreditOpenCents: zahlen.pillar3aCreditOpenCents ?? 0,
    },
  }
}
