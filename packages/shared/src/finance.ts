import { z } from 'zod'

export const MONTH_NAMES = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
] as const

export function monthName(month: number): string {
  return MONTH_NAMES[month - 1] ?? String(month)
}

/**
 * Eine Liste von Monaten so, wie man sie ausspricht: Was zusammenhängt, wird
 * zu „Januar–März", der Rest kommt mit Komma dahinter. „Januar–März, Juni"
 * liest sich in einer Zeile, zwölf Monatsnamen tun das nicht.
 */
export function monthListLabel(months: readonly number[]): string {
  const sorted = normalizeMonths(months)
  if (sorted.length === 0) return ''

  const parts: string[] = []
  let from = sorted[0] as number
  let to = from

  for (const month of sorted.slice(1)) {
    if (month === to + 1) {
      to = month
      continue
    }
    parts.push(from === to ? monthName(from) : `${monthName(from)}–${monthName(to)}`)
    from = month
    to = month
  }
  parts.push(from === to ? monthName(from) : `${monthName(from)}–${monthName(to)}`)

  return parts.join(', ')
}

/**
 * Der Zehnte ist ein Zehntel – daher der Name.
 *
 * Stand früher als einstellbarer Satz in der Datenbank. Ein Feld, das seit
 * jeher auf demselben Wert steht und für das es keinen zweiten gibt, ist
 * keine Einstellung, sondern eine Stelle zum Verstellen.
 */
export const TITHING_RATE = 0.1

export const DONATION_KINDS = ['zehnten', 'fastopfer', 'andere'] as const
export type DonationKind = (typeof DONATION_KINDS)[number]

export const DONATION_LABELS: Record<DonationKind, string> = {
  zehnten: 'Zehnter',
  fastopfer: 'Fastopfer',
  andere: 'Weitere Spende',
}

/**
 * Was sich von einem Abzug – den Steuern, der Krankenkasse oder der Säule 3a
 * – überhaupt verrechnen lässt: ein Zehntel.
 *
 * Ein Abzug mindert nicht die Zahlung, sondern das Einkommen, auf das der
 * Zehnte gerechnet wird. Von CHF 15'000 Steuern bleiben darum CHF 1'500
 * übrig, um die es beim Zehnten weniger wird – und nicht die ganze Summe.
 * Für CHF 6'000 Krankenkasse gilt dasselbe: CHF 600.
 */
export function deductionCreditFor(cents: number): number {
  return Math.round(cents * TITHING_RATE)
}

/** Ein Zehntel eines Steuerbetrags – siehe `deductionCreditFor`. */
export function taxCreditFor(taxCents: number): number {
  return deductionCreditFor(taxCents)
}

// ---------------------------------------------------------------- Schemas

/**
 * Ein Steuerbetrag eines Jahres, etwa die Bundessteuer. Ein Jahr kann mehrere
 * haben – verrechnet wird ihre Summe.
 */
export const taxEntrySchema = z.object({
  id: z.string(),
  /** Das Steuerjahr, für das der Betrag geschuldet ist. */
  year: z.number().int(),
  /** z. B. „Bundessteuer". Leer, wenn der Betrag keinen Namen braucht. */
  label: z.string(),
  amountCents: z.number().int(),
})

export type TaxEntry = z.infer<typeof taxEntrySchema>

/**
 * Die Steuern eines Jahres werden als Ganzes gespeichert, wie ein Monat: Was
 * nicht mitkommt, ist gelöscht. Es sind eine Handvoll Zeilen in einem
 * Fenster, das von selbst speichert – einzelne IDs nachzuhalten lohnt nicht.
 *
 * Wann das Guthaben daraus verrechnet wird, entscheidet sich nicht hier,
 * sondern bei jeder Zahlung – dort weiss man, was bis dahin angefallen ist.
 */
export const saveTaxesSchema = z.object({
  entries: z
    .array(
      z.object({
        label: z.string().trim().max(60).default(''),
        amountCents: z.number().int().min(0).max(100_000_000),
      }),
    )
    .max(20),
})

export type SaveTaxesInput = z.infer<typeof saveTaxesSchema>

/**
 * Ein Stück Steuerguthaben, das eine Zahlung verrechnet: aus welchem
 * Steuerjahr, und wie viel.
 */
export const taxCreditSchema = z.object({
  taxYear: z.number().int(),
  amountCents: z.number().int().min(0),
})

export type TaxCredit = z.infer<typeof taxCreditSchema>

/**
 * Ein Krankenkassenbetrag eines Jahres, etwa die Prämien oder die Franchise.
 *
 * Gebaut und verrechnet wie die Steuern: Die Kosten der Krankenkasse mindern
 * das Einkommen, auf das der Zehnte gerechnet wird. Ein Jahr kann mehrere
 * Beträge haben – verrechenbar ist ein Zehntel ihrer Summe, und wann, das
 * entscheidet sich bei der Zahlung.
 */
export const healthInsuranceEntrySchema = z.object({
  id: z.string(),
  /** Das Jahr, für das die Kosten angefallen sind. */
  year: z.number().int(),
  /** z. B. „Prämien" oder „Franchise". Leer, wenn der Betrag keinen Namen braucht. */
  label: z.string(),
  amountCents: z.number().int(),
})

export type HealthInsuranceEntry = z.infer<typeof healthInsuranceEntrySchema>

/** Die Krankenkasse eines Jahres wird gespeichert wie seine Steuern: als Ganzes. */
export const saveHealthInsuranceSchema = saveTaxesSchema

export type SaveHealthInsuranceInput = z.infer<typeof saveHealthInsuranceSchema>

/**
 * Ein Stück Krankenkassen-Guthaben, das eine Zahlung verrechnet: aus welchem
 * Jahr, und wie viel.
 */
export const healthInsuranceCreditSchema = z.object({
  year: z.number().int(),
  amountCents: z.number().int().min(0),
})

export type HealthInsuranceCredit = z.infer<typeof healthInsuranceCreditSchema>

/**
 * Eine Einzahlung in die Säule 3a eines Jahres, etwa je Konto oder Person.
 *
 * Gebaut und verrechnet wie die Steuern und die Krankenkasse: Was in die
 * Säule 3a fliesst, mindert das Einkommen, auf das der Zehnte gerechnet wird.
 * Verrechenbar ist ein Zehntel der Summe eines Jahres, wann, entscheidet sich
 * bei der Zahlung.
 */
export const pillar3aEntrySchema = z.object({
  id: z.string(),
  /** Das Jahr, für das eingezahlt wurde. */
  year: z.number().int(),
  /** z. B. „Einzahlung" oder der Name des Kontos. Leer, wenn es keinen braucht. */
  label: z.string(),
  amountCents: z.number().int(),
})

export type Pillar3aEntry = z.infer<typeof pillar3aEntrySchema>

/** Die Säule 3a eines Jahres wird gespeichert wie seine Steuern: als Ganzes. */
export const savePillar3aSchema = saveTaxesSchema

export type SavePillar3aInput = z.infer<typeof savePillar3aSchema>

/**
 * Ein Stück Guthaben aus der Säule 3a, das eine Zahlung verrechnet: aus
 * welchem Jahr, und wie viel.
 */
export const pillar3aCreditSchema = z.object({
  year: z.number().int(),
  amountCents: z.number().int().min(0),
})

export type Pillar3aCredit = z.infer<typeof pillar3aCreditSchema>

export const incomeEntrySchema = z.object({
  id: z.string(),
  year: z.number().int(),
  month: z.number().int().min(1).max(12),
  userId: z.string(),
  /** Leer für den normalen Lohn, sonst z. B. „Bonus" oder „Nebenjob". */
  label: z.string(),
  amountCents: z.number().int(),
})

export type IncomeEntry = z.infer<typeof incomeEntrySchema>

/**
 * Ein Monat wird immer als Ganzes gespeichert. Das UI zeigt zwei Felder plus
 * allfällige weitere Einnahmen – was nicht mitkommt, ist gelöscht. Das erspart
 * das Nachhalten einzelner IDs auf einem Bildschirm, den man in zehn Sekunden
 * ausfüllen können soll.
 */
export const saveMonthSchema = z.object({
  entries: z
    .array(
      z.object({
        userId: z.string().min(1),
        label: z.string().trim().max(60).default(''),
        amountCents: z.number().int().min(0).max(100_000_000),
      }),
    )
    .max(20),
})

export type SaveMonthInput = z.infer<typeof saveMonthSchema>

export const donationSchema = z.object({
  id: z.string(),
  year: z.number().int(),
  kind: z.enum(DONATION_KINDS),
  amountCents: z.number().int(),
  paidOn: z.string(),
  /** Die Monate, die diese Zahlung abrechnet – aufsteigend und ohne Doppel. */
  coversMonths: z.array(z.number().int().min(1).max(12)),
  /** Nur beim Zehnten: wie viel Steuerguthaben mit ihr verrechnet wurde. */
  taxAppliedCents: z.number().int().min(0),
  /** Woher dieses Guthaben stammt – je Steuerjahr, das älteste zuerst. */
  taxCredits: z.array(taxCreditSchema),
  /** Nur beim Zehnten: wie viel Krankenkassen-Guthaben mit ihr verrechnet wurde. */
  healthInsuranceAppliedCents: z.number().int().min(0),
  /** Woher dieses Guthaben stammt – je Jahr der Krankenkasse, das älteste zuerst. */
  healthInsuranceCredits: z.array(healthInsuranceCreditSchema),
  /** Nur beim Zehnten: wie viel Guthaben aus der Säule 3a mit ihr verrechnet wurde. */
  pillar3aAppliedCents: z.number().int().min(0),
  /** Woher dieses Guthaben stammt – je Jahr der Säule 3a, das älteste zuerst. */
  pillar3aCredits: z.array(pillar3aCreditSchema),
  createdBy: z.string(),
  createdAt: z.string(),
})

export type Donation = z.infer<typeof donationSchema>

/**
 * Eine Zahlung, wie sie im Alltag stattfindet: Man hakt die Monate ab, die
 * noch nicht abgerechnet sind, und überweist, was dafür zusammenkommt.
 *
 * Eingegeben wird nur, was man wirklich weiss – die Monate, das Fastopfer je
 * Monat, das verrechnete Guthaben aus Steuern und Krankenkasse samt den
 * Jahren, aus denen es stammt, und der Zahltag. Der Zehnte selbst ergibt sich
 * aus dem erfassten Einkommen dieser Monate; ein Feld dafür wäre eine
 * Gelegenheit, sich zu vertippen.
 *
 * Gespeichert werden zwei Zeilen (Zehnter und Fastopfer), weil die Kirche
 * beides getrennt ausweist.
 */
export const createPaymentSchema = z.object({
  /** Die abgehakten Monate. Ohne Monat gibt es nichts abzurechnen. */
  months: z.array(z.number().int().min(1).max(12)).min(1).max(12),
  fastOfferingPerMonthCents: z.number().int().min(0).max(10_000_000).default(0),
  /** Wie viel Steuerguthaben diese Zahlung verrechnet. */
  taxAppliedCents: z.number().int().min(0).max(100_000_000).default(0),
  /**
   * Die angehakten Steuerjahre – aus ihnen stammt das Guthaben. Leer heisst:
   * aus allen, in denen noch etwas offen ist, das älteste zuerst.
   *
   * Fehlt das Feld ganz, kommt die Zahlung von einer App aus der Zeit vor den
   * Steuerjahren. Die kannte nur die Steuern des eigenen Jahres, und dabei
   * bleibt es für sie (siehe `finance-compat.ts` im Backend).
   */
  taxYears: z.array(z.number().int().min(2000).max(2100)).max(100).optional(),
  /** Wie viel Guthaben aus der Krankenkasse diese Zahlung verrechnet. */
  healthInsuranceAppliedCents: z.number().int().min(0).max(100_000_000).default(0),
  /**
   * Die angehakten Jahre der Krankenkasse. Leer heisst wie bei den Steuern:
   * aus allen, in denen noch etwas offen ist, das älteste zuerst. Eine App
   * von vor der Krankenkasse schickt weder das noch einen Betrag – und
   * verrechnet damit nichts daraus.
   */
  healthInsuranceYears: z.array(z.number().int().min(2000).max(2100)).max(100).default([]),
  /** Wie viel Guthaben aus der Säule 3a diese Zahlung verrechnet. */
  pillar3aAppliedCents: z.number().int().min(0).max(100_000_000).default(0),
  /** Die angehakten Jahre der Säule 3a – leer heisst wie bei der Krankenkasse: aus allen. */
  pillar3aYears: z.array(z.number().int().min(2000).max(2100)).max(100).default([]),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT'),
})

export type CreatePaymentInput = z.infer<typeof createPaymentSchema>

// ---------------------------------------------------------------- Berechnung

export interface MonthFigures {
  month: number
  /** Summe aller Einnahmen dieses Monats. */
  incomeCents: number
  /** Ein Zehntel davon – vor der Verrechnung der Steuern. */
  tithingCents: number
  /** Ob für diesen Monat überhaupt etwas erfasst ist. */
  entered: boolean
}

export interface YearFigures {
  months: MonthFigures[]
  /** Letzter Monat, für den etwas erfasst ist. 0 = noch nichts. */
  lastEnteredMonth: number

  totalIncomeCents: number
  /** Ein Zehntel davon – der geschuldete Zehnte, vor jeder Verrechnung. */
  owedTithingCents: number
  /** Was an Zehnten einbezahlt wurde. */
  paidTithingCents: number

  /** Die Steuern dieses Jahres – die Summe seiner Einträge. */
  taxTotalCents: number
  /** Ein Zehntel davon: mehr lässt sich aus diesem Steuerjahr nicht verrechnen. */
  taxCreditTotalCents: number
  /**
   * Was die Zahlungen dieses Jahres an Steuerguthaben verrechnet haben – aus
   * welchem Steuerjahr auch immer. Um so viel wird der Zehnte kleiner.
   */
  taxCreditAppliedCents: number
  /** Was vom Guthaben dieses Steuerjahres noch nicht verrechnet ist. Nie negativ. */
  taxCreditOpenCents: number

  /** Die Krankenkasse dieses Jahres – die Summe ihrer Einträge. */
  healthInsuranceTotalCents: number
  /** Ein Zehntel davon: mehr lässt sich aus der Krankenkasse dieses Jahres nicht verrechnen. */
  healthInsuranceCreditTotalCents: number
  /**
   * Was die Zahlungen dieses Jahres an Krankenkassen-Guthaben verrechnet
   * haben – aus welchem Jahr auch immer. Um so viel wird der Zehnte kleiner.
   */
  healthInsuranceCreditAppliedCents: number
  /** Was vom Guthaben der Krankenkasse dieses Jahres noch offen ist. Nie negativ. */
  healthInsuranceCreditOpenCents: number

  /** Die Säule 3a dieses Jahres – die Summe ihrer Einträge. */
  pillar3aTotalCents: number
  /** Ein Zehntel davon: mehr lässt sich aus der Säule 3a dieses Jahres nicht verrechnen. */
  pillar3aCreditTotalCents: number
  /**
   * Was die Zahlungen dieses Jahres an Guthaben aus der Säule 3a verrechnet
   * haben – aus welchem Jahr auch immer. Um so viel wird der Zehnte kleiner.
   */
  pillar3aCreditAppliedCents: number
  /** Was vom Guthaben der Säule 3a dieses Jahres noch offen ist. Nie negativ. */
  pillar3aCreditOpenCents: number

  /**
   * Zehnter minus bezahlt minus verrechnetes Guthaben (Steuern, Krankenkasse,
   * Säule 3a). Nie negativ.
   */
  openTithingCents: number
  paidFastOfferingCents: number

  /** Die Monate, die eine Zahlung abrechnet – aufsteigend. */
  settledMonths: number[]
  /** Die Monate, für die etwas erfasst und noch nicht abgerechnet ist. */
  openMonths: number[]
}

/**
 * Rechnet ein Jahr durch.
 *
 * Die Rechnung ist bewusst eine Jahresrechnung und keine Aneinanderreihung
 * von Monaten: Einkommen aufsummieren, davon ein Zehntel – und dagegen das
 * Bezahlte und das verrechnete Steuerguthaben. Was bleibt, ist offen.
 *
 * Früher stand hier eine kumulative Monatsrechnung, weil die Jahressteuer zu
 * zwölfteln war. Seit die Steuer bei der Zahlung verrechnet wird und nicht
 * mehr über die Monate verteilt, ist das nicht mehr nötig – und ein Monat
 * ohne Lohn hat keinen negativen Zehnten mehr, was am Bildschirm nie jemand
 * erklären konnte.
 *
 * Der Monatswert ist damit schlicht ein Zehntel des Monatseinkommens. Die
 * Summe der Monate ist der geschuldete Zehnte; was das Steuerguthaben davon
 * abzieht, steht in der Jahresübersicht.
 *
 * `tax` ist das Steuerjahr mit derselben Zahl, aus `computeTaxYears`. Fehlt
 * es, sind für das Jahr keine Steuern hinterlegt. `healthInsurance` ist
 * dasselbe für die Krankenkasse, aus `computeHealthInsuranceYears`, und
 * `pillar3a` für die Säule 3a, aus `computePillar3aYears`.
 */
export function computeYear(
  entries: readonly IncomeEntry[],
  donations: readonly Donation[],
  tax?: TaxYearFigures,
  healthInsurance?: HealthInsuranceYearFigures,
  pillar3a?: Pillar3aYearFigures,
): YearFigures {
  const income = monthlyTotals(entries)

  // „Erfasst" heisst: Es gibt einen Eintrag – auch einen über 0. Ein Monat
  // ohne Lohn ist eine Angabe, kein fehlender Wert.
  let lastEnteredMonth = 0
  for (const entry of entries) {
    if (entry.month > lastEnteredMonth && entry.month <= 12) lastEnteredMonth = entry.month
  }

  const months: MonthFigures[] = []
  let totalIncomeCents = 0

  for (let month = 1; month <= 12; month += 1) {
    const entered = month <= lastEnteredMonth
    const incomeCents = entered ? (income[month - 1] ?? 0) : 0
    totalIncomeCents += incomeCents

    months.push({
      month,
      incomeCents,
      tithingCents: Math.round(incomeCents * TITHING_RATE),
      entered,
    })
  }

  const owedTithingCents = Math.round(totalIncomeCents * TITHING_RATE)
  const paidTithingCents = sumDonations(donations, 'zehnten')

  // Den Zehnten dieses Jahres mindert, was seine Zahlungen verrechnet haben –
  // auch wenn das Guthaben aus den Steuern eines anderen Jahres stammt.
  const taxCreditAppliedCents = donations.reduce(
    (sum, donation) => sum + donation.taxAppliedCents,
    0,
  )
  // Ebenso das Guthaben aus der Krankenkasse.
  const healthInsuranceCreditAppliedCents = donations.reduce(
    (sum, donation) => sum + donation.healthInsuranceAppliedCents,
    0,
  )
  // Und das aus der Säule 3a.
  const pillar3aCreditAppliedCents = donations.reduce(
    (sum, donation) => sum + donation.pillar3aAppliedCents,
    0,
  )

  // Der Abrechnungsstand folgt den Zahlungen: abgerechnet ist, was eine
  // Zahlung abhakt. Eine gelöschte Zahlung gibt ihre Monate damit wieder
  // frei, und es gibt keine zweite Stelle, an der von Hand nachzuführen wäre.
  const settled = new Set<number>()
  for (const donation of donations) {
    if (donation.kind !== 'zehnten') continue
    for (const month of donation.coversMonths) settled.add(month)
  }
  const settledMonths = [...settled].sort((a, b) => a - b)

  const openMonths = months
    .filter((month) => month.entered && !settled.has(month.month))
    .map((month) => month.month)

  return {
    months,
    lastEnteredMonth,
    totalIncomeCents,
    owedTithingCents,
    paidTithingCents,
    taxTotalCents: tax?.taxCents ?? 0,
    taxCreditTotalCents: tax?.creditCents ?? 0,
    taxCreditAppliedCents,
    taxCreditOpenCents: tax?.openCents ?? 0,
    healthInsuranceTotalCents: healthInsurance?.totalCents ?? 0,
    healthInsuranceCreditTotalCents: healthInsurance?.creditCents ?? 0,
    healthInsuranceCreditAppliedCents,
    healthInsuranceCreditOpenCents: healthInsurance?.openCents ?? 0,
    pillar3aTotalCents: pillar3a?.totalCents ?? 0,
    pillar3aCreditTotalCents: pillar3a?.creditCents ?? 0,
    pillar3aCreditAppliedCents,
    pillar3aCreditOpenCents: pillar3a?.openCents ?? 0,
    openTithingCents: Math.max(
      0,
      owedTithingCents -
        paidTithingCents -
        taxCreditAppliedCents -
        healthInsuranceCreditAppliedCents -
        pillar3aCreditAppliedCents,
    ),
    paidFastOfferingCents: sumDonations(donations, 'fastopfer'),
    settledMonths,
    openMonths,
  }
}

// ------------------------------------------------- Steuer- und Kassenjahre

/**
 * Ein Jahr eines Abzugs – der Steuern, der Krankenkasse oder der Säule 3a:
 * was anfiel und was davon verrechnet ist.
 */
export interface DeductionYearFigures {
  year: number
  /** Die Summe seiner Einträge. */
  totalCents: number
  /** Ein Zehntel davon – mehr lässt sich aus diesem Jahr nicht verrechnen. */
  creditCents: number
  /** Was Zahlungen davon schon verrechnet haben, gleich in welchem Jahr. */
  appliedCents: number
  /** Was noch zu verrechnen bleibt. Nie negativ. */
  openCents: number
  /** Die Bezeichnungen der Einträge in ihrer Reihenfolge, leere weggelassen. */
  labels: string[]
}

/** Ein Jahr der Krankenkasse: was an Kosten anfiel und was davon verrechnet ist. */
export type HealthInsuranceYearFigures = DeductionYearFigures

/** Ein Jahr der Säule 3a: was eingezahlt wurde und was davon verrechnet ist. */
export type Pillar3aYearFigures = DeductionYearFigures

/**
 * Stellt die Jahre eines Abzugs nebeneinander, das älteste zuerst.
 *
 * Steuern, Krankenkasse und Säule 3a rechnen gleich: Das Guthaben gehört dem
 * Jahr, in dem die Kosten anfielen, und nicht dem Jahr der Zahlung. Eine Zahlung im
 * März 2026 darf verrechnen, was 2025 anfiel – und was sie davon nimmt, fehlt
 * danach bei 2025 und nirgends sonst.
 *
 * Verrechenbar ist ein Zehntel der Summe aller Einträge, nicht die Summe der
 * einzelnen Zehntel: Bundessteuer und Staatssteuer sind Teile einer Rechnung,
 * Prämien und Franchise Teile derselben Kosten. Ein Jahr taucht auf, sobald
 * es Einträge hat oder eine Zahlung etwas daraus verrechnet hat – auch wenn
 * seine Einträge danach gelöscht wurden.
 */
function computeDeductionYears(
  entries: readonly { year: number; label: string; amountCents: number }[],
  credits: readonly { year: number; amountCents: number }[],
): DeductionYearFigures[] {
  const years = new Map<number, { totalCents: number; appliedCents: number; labels: string[] }>()
  const yearOf = (year: number) => {
    let figures = years.get(year)
    if (!figures) {
      figures = { totalCents: 0, appliedCents: 0, labels: [] }
      years.set(year, figures)
    }
    return figures
  }

  for (const entry of entries) {
    const figures = yearOf(entry.year)
    figures.totalCents += entry.amountCents
    const label = entry.label.trim()
    if (label) figures.labels.push(label)
  }
  for (const credit of credits) yearOf(credit.year).appliedCents += credit.amountCents

  return [...years]
    .sort(([a], [b]) => a - b)
    .map(([year, figures]) => {
      const creditCents = deductionCreditFor(figures.totalCents)
      return {
        year,
        totalCents: figures.totalCents,
        creditCents,
        appliedCents: figures.appliedCents,
        openCents: Math.max(0, creditCents - figures.appliedCents),
        labels: figures.labels,
      }
    })
}

/**
 * Die Jahre der Krankenkasse, das älteste zuerst – gerechnet wie die
 * Steuerjahre (siehe `computeDeductionYears`).
 */
export function computeHealthInsuranceYears(
  entries: readonly Pick<HealthInsuranceEntry, 'year' | 'label' | 'amountCents'>[],
  credits: readonly HealthInsuranceCredit[],
): HealthInsuranceYearFigures[] {
  return computeDeductionYears(entries, credits)
}

/** Die Jahre der Säule 3a, das älteste zuerst – gerechnet wie die Steuerjahre. */
export function computePillar3aYears(
  entries: readonly Pick<Pillar3aEntry, 'year' | 'label' | 'amountCents'>[],
  credits: readonly Pillar3aCredit[],
): Pillar3aYearFigures[] {
  return computeDeductionYears(entries, credits)
}

/**
 * Ein Steuerjahr: was an Steuern anfiel und was davon verrechnet ist.
 *
 * Dieselben Zahlen wie `DeductionYearFigures`, nur heisst die Summe hier
 * `taxCents` – unter diesem Namen liest sie die App, seit es Steuerjahre gibt.
 */
export interface TaxYearFigures {
  year: number
  /** Die Summe seiner Einträge. */
  taxCents: number
  /** Ein Zehntel davon – mehr lässt sich aus diesem Jahr nicht verrechnen. */
  creditCents: number
  /** Was Zahlungen davon schon verrechnet haben, gleich in welchem Jahr. */
  appliedCents: number
  /** Was noch zu verrechnen bleibt. Nie negativ. */
  openCents: number
  /** Die Bezeichnungen der Einträge in ihrer Reihenfolge, leere weggelassen. */
  labels: string[]
}

/**
 * Stellt die Steuerjahre nebeneinander, das älteste zuerst.
 *
 * Die Steuern eines Jahres stehen meist erst im nächsten fest – darum gehört
 * das Guthaben dem Steuerjahr. Gerechnet wird wie bei der Krankenkasse,
 * siehe `computeDeductionYears`.
 */
export function computeTaxYears(
  entries: readonly Pick<TaxEntry, 'year' | 'label' | 'amountCents'>[],
  credits: readonly TaxCredit[],
): TaxYearFigures[] {
  return computeDeductionYears(
    entries,
    credits.map((credit) => ({ year: credit.taxYear, amountCents: credit.amountCents })),
  ).map(({ totalCents, ...figures }) => ({ ...figures, taxCents: totalCents }))
}

// ------------------------------------------------------- Rechnung je Zahlung

export interface PaymentDraft {
  /** Die abgehakten Monate. */
  months: readonly number[]
  fastOfferingPerMonthCents: number
  /** Was an Steuerguthaben verrechnet werden soll – wird gedeckelt. */
  taxAppliedCents: number
  /**
   * Die angehakten Steuerjahre, aus denen das Guthaben stammt. Leer oder
   * weggelassen heisst: aus allen mit offenem Rest, das älteste zuerst.
   */
  taxYears?: readonly number[]
  /** Was an Guthaben aus der Krankenkasse verrechnet werden soll – wird gedeckelt. */
  healthInsuranceAppliedCents?: number
  /** Die angehakten Jahre der Krankenkasse – leer oder weggelassen wie bei `taxYears`. */
  healthInsuranceYears?: readonly number[]
  /** Was an Guthaben aus der Säule 3a verrechnet werden soll – wird gedeckelt. */
  pillar3aAppliedCents?: number
  /** Die angehakten Jahre der Säule 3a – leer oder weggelassen wie bei `taxYears`. */
  pillar3aYears?: readonly number[]
}

export interface PaymentFigures {
  /** Die Monate der Zahlung, aufsteigend und ohne Doppel. */
  months: number[]
  /** Einkommen der gewählten Monate. */
  incomeCents: number
  /** Ein Zehntel davon – der Zehnte dieser Zahlung. */
  tithingCents: number
  /** Was in den gewählten Steuerjahren noch an Guthaben offen ist. */
  availableTaxCreditCents: number
  /** So viel Steuerguthaben lässt sich hier höchstens verrechnen. */
  maxTaxCreditCents: number
  /** Was tatsächlich verrechnet wird: der Wunsch, gedeckelt. */
  taxAppliedCents: number
  /** Woher das Verrechnete stammt – je Steuerjahr, das älteste zuerst. */
  taxCredits: TaxCredit[]
  /** Was in den gewählten Jahren der Krankenkasse noch an Guthaben offen ist. */
  availableHealthInsuranceCreditCents: number
  /**
   * So viel Guthaben aus der Krankenkasse lässt sich hier höchstens
   * verrechnen: nach den Steuern, mit dem, was die Zahlung dann noch trägt.
   */
  maxHealthInsuranceCreditCents: number
  /** Was aus der Krankenkasse tatsächlich verrechnet wird: der Wunsch, gedeckelt. */
  healthInsuranceAppliedCents: number
  /** Woher das Verrechnete stammt – je Jahr der Krankenkasse, das älteste zuerst. */
  healthInsuranceCredits: HealthInsuranceCredit[]
  /** Was in den gewählten Jahren der Säule 3a noch an Guthaben offen ist. */
  availablePillar3aCreditCents: number
  /**
   * So viel Guthaben aus der Säule 3a lässt sich hier höchstens verrechnen:
   * nach Steuern und Krankenkasse, mit dem, was die Zahlung dann noch trägt.
   */
  maxPillar3aCreditCents: number
  /** Was aus der Säule 3a tatsächlich verrechnet wird: der Wunsch, gedeckelt. */
  pillar3aAppliedCents: number
  /** Woher das Verrechnete stammt – je Jahr der Säule 3a, das älteste zuerst. */
  pillar3aCredits: Pillar3aCredit[]
  /** Fastopfer je Monat mal Anzahl Monate. */
  fastOfferingCents: number
  /** Der Zehnte, wie er einbezahlt wird: nach Abzug des Guthabens aus allen drei Abzügen. */
  netTithingCents: number
  /** Was insgesamt zu überweisen ist. */
  totalCents: number
}

/**
 * Rechnet eine Zahlung aus, bevor es sie gibt.
 *
 * Dieselbe Funktion rechnet die Vorschau im Fenster und den Beleg auf dem
 * Server. So kann am Bildschirm keine andere Zahl stehen als gleich danach in
 * der Liste – und was sich nicht verrechnen lässt, wird an beiden Orten
 * gleich gedeckelt statt einmal abgewiesen und einmal übernommen.
 *
 * `taxYears` sind die Steuerjahre, wie `computeTaxYears` sie liefert – mit
 * dem, was in jedem noch offen ist. `healthInsuranceYears` dasselbe für
 * die Krankenkasse, aus `computeHealthInsuranceYears`, und `pillar3aYears`
 * für die Säule 3a, aus `computePillar3aYears`.
 *
 * Alle drei zusammen verrechnen höchstens den Zehnten dieser Zahlung. Reicht
 * er nicht für alles, kommen sie in der Reihenfolge des Fensters dran: zuerst
 * die Steuern, dann die Krankenkasse, dann die Säule 3a – jede mit dem, was
 * übrig bleibt. Was die Zahlung nicht mehr trägt, bleibt in seinem Jahr stehen.
 */
export function computePayment(
  entries: readonly IncomeEntry[],
  draft: PaymentDraft,
  taxYears: readonly Pick<DeductionYearFigures, 'year' | 'openCents'>[],
  healthInsuranceYears: readonly Pick<DeductionYearFigures, 'year' | 'openCents'>[] = [],
  pillar3aYears: readonly Pick<DeductionYearFigures, 'year' | 'openCents'>[] = [],
): PaymentFigures {
  const months = normalizeMonths(draft.months)
  const chosen = new Set(months)

  const incomeCents = entries
    .filter((entry) => chosen.has(entry.month))
    .reduce((sum, entry) => sum + entry.amountCents, 0)
  const tithingCents = Math.round(incomeCents * TITHING_RATE)

  const tax = drawCredit(taxYears, draft.taxYears, draft.taxAppliedCents, tithingCents)
  const healthInsurance = drawCredit(
    healthInsuranceYears,
    draft.healthInsuranceYears,
    draft.healthInsuranceAppliedCents ?? 0,
    tithingCents - tax.appliedCents,
  )
  const pillar3a = drawCredit(
    pillar3aYears,
    draft.pillar3aYears,
    draft.pillar3aAppliedCents ?? 0,
    tithingCents - tax.appliedCents - healthInsurance.appliedCents,
  )

  const netTithingCents =
    tithingCents - tax.appliedCents - healthInsurance.appliedCents - pillar3a.appliedCents
  const fastOfferingCents = Math.max(0, draft.fastOfferingPerMonthCents) * months.length

  return {
    months,
    incomeCents,
    tithingCents,
    availableTaxCreditCents: tax.availableCents,
    maxTaxCreditCents: tax.maxCents,
    taxAppliedCents: tax.appliedCents,
    taxCredits: tax.parts.map((part) => ({ taxYear: part.year, amountCents: part.amountCents })),
    availableHealthInsuranceCreditCents: healthInsurance.availableCents,
    maxHealthInsuranceCreditCents: healthInsurance.maxCents,
    healthInsuranceAppliedCents: healthInsurance.appliedCents,
    healthInsuranceCredits: healthInsurance.parts,
    availablePillar3aCreditCents: pillar3a.availableCents,
    maxPillar3aCreditCents: pillar3a.maxCents,
    pillar3aAppliedCents: pillar3a.appliedCents,
    pillar3aCredits: pillar3a.parts,
    fastOfferingCents,
    netTithingCents,
    totalCents: netTithingCents + fastOfferingCents,
  }
}

/**
 * Nimmt Guthaben aus den Jahren eines Abzugs – den Steuern, der Krankenkasse
 * oder der Säule 3a – und sagt, aus welchem Jahr wie viel.
 *
 * Das Guthaben stammt aus den angehakten Jahren – oder, ist keines angehakt,
 * aus allen mit offenem Rest. Das älteste kommt zuerst dran: Es wartet am
 * längsten, und ein Betrag von Hand soll kein junges Jahr anbrechen, während
 * ein altes offen bleibt.
 *
 * Verrechnet werden kann nur, was noch an Guthaben da ist – und höchstens
 * `capCents`, was die Zahlung an Zehnten trägt. Ein Rest bleibt stehen und
 * wartet auf die nächste Zahlung; ein negativer Beleg wäre keine Zahlung.
 */
function drawCredit(
  years: readonly Pick<DeductionYearFigures, 'year' | 'openCents'>[],
  pickedYears: readonly number[] | undefined,
  wishCents: number,
  capCents: number,
): {
  availableCents: number
  maxCents: number
  appliedCents: number
  parts: { year: number; amountCents: number }[]
} {
  const picked = new Set(pickedYears ?? [])
  const sources = years
    .filter((year) => year.openCents > 0 && (picked.size === 0 || picked.has(year.year)))
    .sort((a, b) => a.year - b.year)
  const availableCents = sources.reduce((sum, year) => sum + year.openCents, 0)

  const maxCents = Math.max(0, Math.min(availableCents, capCents))
  const appliedCents = Math.min(Math.max(0, wishCents), maxCents)

  const parts: { year: number; amountCents: number }[] = []
  let rest = appliedCents
  for (const source of sources) {
    if (rest === 0) break
    const amountCents = Math.min(rest, source.openCents)
    parts.push({ year: source.year, amountCents })
    rest -= amountCents
  }

  return { availableCents, maxCents, appliedCents, parts }
}

/** Monate aufsteigend, ohne Doppel und ohne Unmögliches. */
export function normalizeMonths(months: readonly number[]): number[] {
  const clean = new Set<number>()
  for (const month of months) {
    if (Number.isInteger(month) && month >= 1 && month <= 12) clean.add(month)
  }
  return [...clean].sort((a, b) => a - b)
}

/** Fasst die Einträge eines Jahres zu zwölf Monatssummen zusammen. */
export function monthlyTotals(entries: readonly IncomeEntry[]): number[] {
  const totals = new Array<number>(12).fill(0)
  for (const entry of entries) {
    const index = entry.month - 1
    if (index >= 0 && index < 12) {
      totals[index] = (totals[index] ?? 0) + entry.amountCents
    }
  }
  return totals
}

export function sumDonations(donations: readonly Donation[], kind: DonationKind): number {
  return donations
    .filter((donation) => donation.kind === kind)
    .reduce((sum, donation) => sum + donation.amountCents, 0)
}
