import {
  computePayment,
  deductionCreditFor,
  DONATION_LABELS,
  formatAmount,
  monthListLabel,
  monthName,
  parseAmountToCents,
  type Donation,
  type IncomeEntry,
  type MonthFigures,
} from '@manager/shared'
import { type FormEvent, type ReactNode, useMemo, useState } from 'react'

import { Button } from '../components/Button'
import { Modal, ModalCloseButton } from '../components/Modal'
import { API_BASE, type FinanceYear } from '../lib/api'
import { saveStateLabel, useAutosave } from '../lib/autosave'
import { useHouseholdUsers } from '../lib/documents'
import {
  useAddPayment,
  useDeleteDonation,
  useFinanceYear,
  useSaveFinanceMonth,
  useSaveHealthInsurance,
  useSaveTaxes,
} from '../lib/finance'

export function Finance() {
  const [year, setYear] = useState(() => new Date().getFullYear())
  const [sheet, setSheet] = useState<SheetState>(null)

  const query = useFinanceYear(year)
  const users = useHouseholdUsers()
  const data = query.data

  return (
    <div className="space-y-4 pb-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Finanzen</h1>
        <YearPicker year={year} onChange={setYear} />
      </div>

      {query.isLoading || !data ? (
        <div className="h-40 animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-900" />
      ) : (
        <>
          <StatusCard data={data} onPay={() => setSheet({ kind: 'zahlung' })} />

          <section>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
              Monate
            </h2>
            <ul className="space-y-1.5">
              {data.figures.months.map((figures) => (
                <MonthRow
                  key={figures.month}
                  figures={figures}
                  settled={data.figures.settledMonths.includes(figures.month)}
                  onClick={() => setSheet({ kind: 'monat', month: figures.month })}
                />
              ))}
            </ul>
          </section>

          <Payments data={data} year={year} />

          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setSheet({ kind: 'steuern' })}>
              Steuern
            </Button>
            <Button variant="secondary" onClick={() => setSheet({ kind: 'krankenkasse' })}>
              Krankenkasse
            </Button>
            <a
              href={`${API_BASE}/api/finanzen/${year}/export.csv`}
              className="col-span-2 inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-300 bg-white px-5 text-base font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              CSV laden
            </a>
          </div>
        </>
      )}

      {data && sheet?.kind === 'monat' ? (
        <MonthEditor
          data={data}
          month={sheet.month}
          users={users.data?.users ?? []}
          onClose={() => setSheet(null)}
        />
      ) : null}

      {data && sheet?.kind === 'zahlung' ? (
        <PaymentEditor data={data} onClose={() => setSheet(null)} />
      ) : null}

      {data && sheet?.kind === 'steuern' ? (
        <TaxEditor data={data} onClose={() => setSheet(null)} />
      ) : null}

      {data && sheet?.kind === 'krankenkasse' ? (
        <HealthInsuranceEditor data={data} onClose={() => setSheet(null)} />
      ) : null}
    </div>
  )
}

type SheetState =
  | null
  | { kind: 'monat'; month: number }
  | { kind: 'zahlung' }
  | { kind: 'steuern' }
  | { kind: 'krankenkasse' }

function YearPicker({ year, onChange }: { year: number; onChange: (year: number) => void }) {
  return (
    <div className="flex items-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700">
      <button
        onClick={() => onChange(year - 1)}
        className="grid size-10 place-items-center text-slate-500"
        aria-label="Vorheriges Jahr"
      >
        ‹
      </button>
      <span className="min-w-14 text-center text-base font-semibold tabular-nums">{year}</span>
      <button
        onClick={() => onChange(year + 1)}
        className="grid size-10 place-items-center text-slate-500"
        aria-label="Nächstes Jahr"
      >
        ›
      </button>
    </div>
  )
}

/**
 * Die Kachel, wegen der man den Bildschirm öffnet – und deshalb ganz oben.
 *
 * Sie beantwortet die ganze Abrechnung in einer Spalte: Was kam herein, was
 * ist davon der Zehnte, was wurde an Steuern und Krankenkasse verrechnet, was
 * ist bezahlt, was bleibt offen.
 */
function StatusCard({ data, onPay }: { data: FinanceYear; onPay: () => void }) {
  const { figures } = data
  const steuerjahr = data.taxYears.find((tax) => tax.year === data.year)
  const andereOffen = data.taxYears.filter((tax) => tax.year !== data.year && tax.openCents > 0)
  const kassenjahr = data.healthInsuranceYears.find((kasse) => kasse.year === data.year)
  const andereKassenOffen = data.healthInsuranceYears.filter(
    (kasse) => kasse.year !== data.year && kasse.openCents > 0,
  )

  return (
    <section className="rounded-2xl bg-brand-800 p-4 text-white">
      <p className="text-sm text-white/70">
        {figures.lastEnteredMonth === 0
          ? `Stand ${data.year}`
          : `Stand bis und mit ${monthName(figures.lastEnteredMonth)}`}
      </p>
      <p className="mt-1 text-3xl font-bold tabular-nums">
        CHF {formatAmount(figures.openTithingCents)}
      </p>
      <p className="text-sm text-white/70">Zehnter noch offen</p>

      <dl className="mt-4 space-y-1 border-t border-white/20 pt-3 text-sm tabular-nums">
        <Row label="Einkommen" value={figures.totalIncomeCents} tone="soft" />
        <Row label="Zehnter (10 %)" value={figures.owedTithingCents} />
        <Row label="− Steuern verrechnet" value={figures.taxCreditAppliedCents} tone="soft" />
        <Row
          label="− Krankenkasse verrechnet"
          value={figures.healthInsuranceCreditAppliedCents}
          tone="soft"
        />
        <Row label="− bereits bezahlt" value={figures.paidTithingCents} tone="soft" />
        <Row label="= offen" value={figures.openTithingCents} />
      </dl>

      <p className="mt-3 text-xs text-white/70">
        {figures.taxTotalCents > 0
          ? `Steuern ${data.year} CHF ${formatAmount(figures.taxTotalCents)}, davon verrechenbar CHF ${formatAmount(figures.taxCreditTotalCents)} (10 %): CHF ${formatAmount(steuerjahr?.appliedCents ?? 0)} verrechnet, CHF ${formatAmount(figures.taxCreditOpenCents)} noch offen.`
          : `Für ${data.year} sind noch keine Steuern hinterlegt – unter „Steuern" eintragen.`}
        {andereOffen.length > 0
          ? ` Aus anderen Steuerjahren noch zu verrechnen: ${andereOffen
              .map((tax) => `${tax.year} CHF ${formatAmount(tax.openCents)}`)
              .join(', ')}.`
          : ''}
      </p>

      <p className="mt-1 text-xs text-white/70">
        {figures.healthInsuranceTotalCents > 0
          ? `Krankenkasse ${data.year} CHF ${formatAmount(figures.healthInsuranceTotalCents)}, davon verrechenbar CHF ${formatAmount(figures.healthInsuranceCreditTotalCents)} (10 %): CHF ${formatAmount(kassenjahr?.appliedCents ?? 0)} verrechnet, CHF ${formatAmount(figures.healthInsuranceCreditOpenCents)} noch offen.`
          : `Für ${data.year} ist noch keine Krankenkasse hinterlegt – unter „Krankenkasse" eintragen.`}
        {andereKassenOffen.length > 0
          ? ` Aus anderen Jahren noch zu verrechnen: ${andereKassenOffen
              .map((kasse) => `${kasse.year} CHF ${formatAmount(kasse.openCents)}`)
              .join(', ')}.`
          : ''}
      </p>

      {figures.paidFastOfferingCents > 0 ? (
        <p className="mt-1 text-xs text-white/70">
          Fastopfer bezahlt: CHF {formatAmount(figures.paidFastOfferingCents)}.
        </p>
      ) : null}

      <p className="mt-1 text-xs text-white/70">
        {figures.settledMonths.length === 0
          ? 'Noch nichts abgerechnet.'
          : `Abgerechnet: ${monthListLabel(figures.settledMonths)}.`}
        {figures.openMonths.length > 0 ? ` Offen: ${monthListLabel(figures.openMonths)}.` : ''}
      </p>

      <button
        onClick={onPay}
        className="mt-3 min-h-11 w-full rounded-xl bg-white/15 text-sm font-semibold backdrop-blur transition active:scale-[0.99]"
      >
        Zahlung erfassen
      </button>
    </section>
  )
}

function Row({
  label,
  value,
  tone,
}: {
  label: string
  value: number
  tone?: 'soft'
}) {
  return (
    <div className="flex justify-between gap-3">
      <dt className={tone === 'soft' ? 'text-white/70' : 'font-semibold'}>{label}</dt>
      <dd className={tone === 'soft' ? 'text-white/70' : 'font-semibold'}>{formatAmount(value)}</dd>
    </div>
  )
}

function MonthRow({
  figures,
  settled,
  onClick,
}: {
  figures: MonthFigures
  settled: boolean
  onClick: () => void
}) {
  return (
    <li>
      <button
        onClick={onClick}
        className="flex min-h-14 w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-left dark:border-slate-800 dark:bg-slate-900"
      >
        <span className="w-24 shrink-0 font-medium">{monthName(figures.month)}</span>

        {figures.entered ? (
          <>
            <span className="min-w-0 flex-1 truncate text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {formatAmount(figures.incomeCents)}
            </span>
            <span className="shrink-0 text-right font-semibold tabular-nums">
              {formatAmount(figures.tithingCents)}
            </span>
          </>
        ) : (
          <span className="flex-1 text-sm text-slate-400">nichts erfasst</span>
        )}

        {/* Die Spalte ist immer gleich breit, ob abgehakt oder nicht – sonst
            springen die Zahlen von Zeile zu Zeile. */}
        <span
          className="w-5 shrink-0 text-center text-emerald-600 dark:text-emerald-400"
          aria-label={settled && figures.entered ? 'abgerechnet' : undefined}
          aria-hidden={settled && figures.entered ? undefined : true}
        >
          {settled && figures.entered ? '✓' : ''}
        </span>
      </button>
    </li>
  )
}

function Payments({ data, year }: { data: FinanceYear; year: number }) {
  const remove = useDeleteDonation(year)
  if (data.donations.length === 0) return null

  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
        Zahlungen
      </h2>
      <ul className="space-y-1.5">
        {data.donations.map((donation) => (
          <li
            key={donation.id}
            className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                {DONATION_LABELS[donation.kind]}
                {donation.coversMonths.length > 0
                  ? ` · ${monthListLabel(donation.coversMonths)}`
                  : ''}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {[formatDate(donation.paidOn), ...appliedLabels(donation)].join(' · ')}
              </p>
            </div>
            <span className="shrink-0 font-semibold tabular-nums">
              {formatAmount(donation.amountCents)}
            </span>
            <button
              onClick={() => {
                if (window.confirm('Diese Zahlung löschen?')) remove.mutate(donation.id)
              }}
              className="shrink-0 px-1 text-slate-400"
              aria-label={`Zahlung vom ${formatDate(donation.paidOn)} löschen`}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function formatDate(iso: string): string {
  const [year, month, day] = iso.split('-')
  return day && month && year ? `${day}.${month}.${year}` : iso
}

/**
 * „Steuern 2025: 1'200.00 verrechnet", „Krankenkasse 2025: 600.00 verrechnet"
 * – samt den Jahren, aus denen es stammt. Nur, was die Zahlung verrechnet hat.
 */
function appliedLabels(donation: Donation): string[] {
  const teile: string[] = []
  if (donation.taxAppliedCents > 0) {
    const jahre = yearListLabel(donation.taxCredits.map((credit) => credit.taxYear))
    teile.push(
      `Steuern ${jahre ? `${jahre}: ` : ''}${formatAmount(donation.taxAppliedCents)} verrechnet`,
    )
  }
  if (donation.healthInsuranceAppliedCents > 0) {
    const jahre = yearListLabel(donation.healthInsuranceCredits.map((credit) => credit.year))
    teile.push(
      `Krankenkasse ${jahre ? `${jahre}: ` : ''}${formatAmount(donation.healthInsuranceAppliedCents)} verrechnet`,
    )
  }
  return teile
}

/** Jahre so, wie man sie ausspricht: „2025", „2024 und 2025", „2023, 2024 und 2025". */
function yearListLabel(years: readonly number[]): string {
  const sorted = [...new Set(years)].sort((a, b) => a - b).map(String)
  const last = sorted.pop()
  if (last === undefined) return ''
  return sorted.length > 0 ? `${sorted.join(', ')} und ${last}` : last
}

// ---------------------------------------------------------------- Fenster

/** Betragsfeld: numerische Tastatur, akzeptiert 8'450.00 genauso wie 8450. */
function AmountField({
  label,
  value,
  onChange,
  hint,
  autoFocus,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: ReactNode
  autoFocus?: boolean
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode="decimal"
        placeholder="0.00"
        autoFocus={autoFocus}
        className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-right text-lg tabular-nums outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/40 dark:border-slate-700 dark:bg-slate-900"
      />
      {hint ? (
        <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{hint}</span>
      ) : null}
    </label>
  )
}

/** Liest ein Betragsfeld: leer ist erlaubt, Unlesbares nicht. */
function readAmount(raw: string): number | null | 'fehler' {
  if (raw.trim() === '') return null
  return parseAmountToCents(raw) ?? 'fehler'
}

function MonthEditor({
  data,
  month,
  users,
  onClose,
}: {
  data: FinanceYear
  month: number
  users: { id: string; name: string }[]
  onClose: () => void
}) {
  const save = useSaveFinanceMonth(data.year)

  // Ein Feld je Haushaltsmitglied, vorbelegt mit dem bereits Erfassten.
  const [amounts, setAmounts] = useState<Record<string, string>>(() => {
    const start: Record<string, string> = {}
    for (const user of users) {
      const entry = data.entries.find(
        (candidate) => candidate.month === month && candidate.userId === user.id && !candidate.label,
      )
      start[user.id] = entry ? formatAmount(entry.amountCents) : ''
    }
    return start
  })

  const [extras, setExtras] = useState<{ userId: string; label: string; amount: string }[]>(() =>
    data.entries
      .filter((entry) => entry.month === month && entry.label)
      .map((entry) => ({
        userId: entry.userId,
        label: entry.label,
        amount: formatAmount(entry.amountCents),
      })),
  )

  /** Alle Felder zusammen, wie sie gespeichert würden – oder null bei Unlesbarem. */
  const entries = useMemo(() => {
    const result: { userId: string; label: string; amountCents: number }[] = []

    for (const user of users) {
      const cents = readAmount(amounts[user.id] ?? '')
      if (cents === 'fehler') return null
      // Leer heisst „nicht erfasst" und wird weggelassen; eine ausdrückliche
      // 0 bleibt erhalten – sie ist eine Angabe.
      if (cents === null) continue
      result.push({ userId: user.id, label: '', amountCents: cents })
    }

    for (const extra of extras) {
      const cents = readAmount(extra.amount)
      if (cents === 'fehler') return null
      if (cents === null) continue
      result.push({ userId: extra.userId, label: extra.label.trim(), amountCents: cents })
    }

    return result
  }, [amounts, extras, users])

  const autosave = useAutosave(
    { entries },
    async (stand) => {
      if (!stand.entries) return
      await save.mutateAsync({ month, input: { entries: stand.entries } })
    },
    { savable: (stand) => stand.entries !== null },
  )

  /**
   * Was die Eingabe bedeutet – gerechnet mit derselben Funktion wie die Liste,
   * nicht mit einer vereinfachten Formel. So kann hier keine andere Zahl
   * stehen als gleich danach im Jahr.
   */
  const vorschau = useMemo(() => {
    if (!entries || entries.length === 0) return null
    const geplant: IncomeEntry[] = entries.map((entry, index) => ({
      id: String(index),
      year: data.year,
      month,
      userId: entry.userId,
      label: entry.label,
      amountCents: entry.amountCents,
    }))
    const ohneDiesenMonat = data.entries.filter((entry) => entry.month !== month)
    return computeMonth([...ohneDiesenMonat, ...geplant], month)
  }, [entries, data, month])

  return (
    <Modal
      onClose={onClose}
      label={`${monthName(month)} ${data.year}`}
      header={
        <>
          <span className="text-sm font-semibold">
            {monthName(month)} {data.year}
          </span>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {saveStateLabel(
                autosave.state,
                entries === null ? 'Betrag nicht lesbar' : undefined,
              )}
            </span>
            <ModalCloseButton onClick={onClose} label="Monat schliessen" />
          </div>
        </>
      }
      footer={
        vorschau ? (
          <dl className="space-y-1 text-sm tabular-nums">
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500 dark:text-slate-400">Einkommen</dt>
              <dd>{formatAmount(vorschau.incomeCents)}</dd>
            </div>
            <div className="flex justify-between gap-3 font-semibold">
              <dt>Zehnter (10 %)</dt>
              <dd>{formatAmount(vorschau.tithingCents)}</dd>
            </div>
          </dl>
        ) : null
      }
    >
      <div className="space-y-4">
        {users.map((user) => (
          <AmountField
            key={user.id}
            label={`Einkommen ${user.name}`}
            value={amounts[user.id] ?? ''}
            onChange={(value) => setAmounts((current) => ({ ...current, [user.id]: value }))}
          />
        ))}

        {extras.map((extra, index) => (
          <div key={index} className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <div className="mb-2 flex gap-2">
              <input
                value={extra.label}
                onChange={(event) =>
                  setExtras((current) =>
                    current.map((item, i) =>
                      i === index ? { ...item, label: event.target.value } : item,
                    ),
                  )
                }
                placeholder="Bezeichnung, z. B. Bonus"
                aria-label="Bezeichnung der weiteren Einnahme"
                className="min-h-12 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-base outline-none dark:border-slate-700 dark:bg-slate-900"
              />
              <button
                type="button"
                onClick={() => setExtras((current) => current.filter((_, i) => i !== index))}
                className="shrink-0 px-2 text-slate-400"
                aria-label="Weitere Einnahme entfernen"
              >
                ✕
              </button>
            </div>
            <div className="flex gap-2">
              <select
                value={extra.userId}
                onChange={(event) =>
                  setExtras((current) =>
                    current.map((item, i) =>
                      i === index ? { ...item, userId: event.target.value } : item,
                    ),
                  )
                }
                aria-label="Wem gehört diese Einnahme"
                className="min-h-12 rounded-xl border border-slate-300 bg-white px-3 text-base dark:border-slate-700 dark:bg-slate-900"
              >
                {users.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.name}
                  </option>
                ))}
              </select>
              <input
                value={extra.amount}
                onChange={(event) =>
                  setExtras((current) =>
                    current.map((item, i) =>
                      i === index ? { ...item, amount: event.target.value } : item,
                    ),
                  )
                }
                inputMode="decimal"
                placeholder="0.00"
                aria-label="Betrag der weiteren Einnahme"
                className="min-h-12 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-right text-base tabular-nums dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={() =>
            setExtras((current) => [...current, { userId: users[0]?.id ?? '', label: '', amount: '' }])
          }
          className="text-left text-sm font-medium text-brand-700 dark:text-brand-400"
        >
          + weitere Einnahme
        </button>
      </div>
    </Modal>
  )
}

/** Der Monatswert, wie ihn die Jahresrechnung sieht. */
function computeMonth(entries: readonly IncomeEntry[], month: number): MonthFigures {
  const incomeCents = entries
    .filter((entry) => entry.month === month)
    .reduce((sum, entry) => sum + entry.amountCents, 0)
  return { month, incomeCents, tithingCents: Math.round(incomeCents / 10), entered: true }
}

/**
 * Zahlung erfassen – man hakt die offenen Monate ab, alles andere rechnet
 * sich daraus.
 *
 * Eingegeben wird nur, was man wirklich weiss: welche Monate abgerechnet
 * werden, wie hoch das Fastopfer je Monat ist, wie viel Guthaben aus Steuern
 * und Krankenkasse verrechnet wird und wann bezahlt wurde. Der Zehnte steht
 * nicht zur Eingabe: Er ist ein Zehntel des erfassten Einkommens dieser
 * Monate, und ein Feld dafür wäre bloss eine Gelegenheit, sich zu vertippen.
 *
 * Steuern und Krankenkasse lassen sich je auf zwei Arten verrechnen: ein Jahr
 * anhaken, dann steht sein ganzes offenes Guthaben im Feld – oder einen
 * Betrag von Hand eintragen, der dann aus dem ältesten offenen Jahr zuerst
 * kommt. Ein Betrag bei angehakten Jahren bleibt in diesen Jahren.
 *
 * Als Einziges hier ohne Autospeichern: Eine Zahlung ist ein Ereignis, kein
 * Text, an dem man arbeitet. Würde beim Tippen gespeichert, entstünde für
 * jeden Zwischenstand ein Beleg.
 */
function PaymentEditor({ data, onClose }: { data: FinanceYear; onClose: () => void }) {
  const add = useAddPayment(data.year)
  const { figures } = data

  // Vorgewählt ist alles Offene – das ist der Normalfall. Wer nur einen Teil
  // zahlt, hakt ab, was er nicht zahlt.
  const [months, setMonths] = useState<number[]>(() => figures.openMonths)
  const [fastOffering, setFastOffering] = useState('')
  const [tax, setTax] = useState('')
  const [taxYears, setTaxYears] = useState<number[]>([])
  const [kasse, setKasse] = useState('')
  const [kassenJahre, setKassenJahre] = useState<number[]>([])
  const [paidOn, setPaidOn] = useState(() => new Date().toISOString().slice(0, 10))
  const [error, setError] = useState<string | null>(null)

  const fastCents = readAmount(fastOffering)
  const taxCents = readAmount(tax)
  const kassenCents = readAmount(kasse)
  const lesbar = fastCents !== 'fehler' && taxCents !== 'fehler' && kassenCents !== 'fehler'

  /**
   * Die Vorschau – gerechnet mit derselben Funktion, die gleich danach auf
   * dem Server den Beleg schreibt. So steht hier keine andere Zahl als dort.
   */
  const rechnung = useMemo(
    () =>
      computePayment(
        data.entries,
        {
          months,
          fastOfferingPerMonthCents: fastCents === 'fehler' ? 0 : (fastCents ?? 0),
          taxAppliedCents: taxCents === 'fehler' ? 0 : (taxCents ?? 0),
          taxYears,
          healthInsuranceAppliedCents: kassenCents === 'fehler' ? 0 : (kassenCents ?? 0),
          healthInsuranceYears: kassenJahre,
        },
        data.taxYears,
        data.healthInsuranceYears,
      ),
    [
      data.entries,
      months,
      fastCents,
      taxCents,
      taxYears,
      kassenCents,
      kassenJahre,
      data.taxYears,
      data.healthInsuranceYears,
    ],
  )

  /** Die Steuerjahre, in denen noch etwas zu verrechnen ist – das älteste zuerst. */
  const offeneJahre = data.taxYears.filter((steuerjahr) => steuerjahr.openCents > 0)
  /** Dasselbe für die Krankenkasse. */
  const offeneKassenJahre = data.healthInsuranceYears.filter((jahr) => jahr.openCents > 0)

  function toggleMonth(month: number) {
    setMonths((current) =>
      current.includes(month) ? current.filter((item) => item !== month) : [...current, month],
    )
  }

  /**
   * Anhaken verrechnet ein Jahr ganz: Ins Feld kommt, was die angehakten
   * Jahre zusammen noch offen haben. Wer weniger will, ändert danach den
   * Betrag – er kommt dann weiter aus den angehakten Jahren.
   */
  function toggleTaxYear(year: number) {
    const next = toggleYear(taxYears, year)
    setTaxYears(next)
    setTax(openSumLabel(offeneJahre, next))
  }

  /** Dasselbe für ein Jahr der Krankenkasse. */
  function toggleKassenJahr(year: number) {
    const next = toggleYear(kassenJahre, year)
    setKassenJahre(next)
    setKasse(openSumLabel(offeneKassenJahre, next))
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()

    if (!lesbar) {
      setError('Bitte einen lesbaren Betrag eingeben.')
      return
    }
    if (months.length === 0) {
      setError('Bitte mindestens einen Monat anhaken.')
      return
    }

    add.mutate(
      {
        months: rechnung.months,
        // Nach der Prüfung oben sind alle Felder lesbar; leer heisst 0.
        fastOfferingPerMonthCents: fastCents ?? 0,
        taxAppliedCents: rechnung.taxAppliedCents,
        // Die Auswahl so, wie sie angehakt ist: Auch ein Jahr, das inzwischen
        // aufgebraucht ist, gehört dazu. Fiele es weg, wäre die Liste leer –
        // und leer hiesse beim Server „aus allen Jahren". Gleich bei der
        // Krankenkasse.
        taxYears,
        healthInsuranceAppliedCents: rechnung.healthInsuranceAppliedCents,
        healthInsuranceYears: kassenJahre,
        paidOn,
      },
      { onSuccess: onClose },
    )
  }

  const monatsWort = months.length === 1 ? '1 Monat' : `${months.length} Monate`

  return (
    <Modal
      onClose={onClose}
      label="Zahlung erfassen"
      header={
        <>
          <span className="text-sm font-semibold">Zahlung erfassen</span>
          <ModalCloseButton onClick={onClose} label="Fenster schliessen" />
        </>
      }
      footer={
        <div className="space-y-3">
          <PaymentSummary rechnung={rechnung} monatsWort={monatsWort} fastCents={fastCents} />

          {error ? <p className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}

          <Button
            type="submit"
            form="zahlung"
            loading={add.isPending}
            disabled={figures.openMonths.length === 0}
          >
            Zahlung erfassen
          </Button>
        </div>
      }
    >
      <form id="zahlung" onSubmit={handleSubmit} className="space-y-4">
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Monate abrechnen</legend>
          {figures.openMonths.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {figures.lastEnteredMonth === 0
                ? 'Für dieses Jahr ist noch kein Einkommen erfasst.'
                : 'Alle erfassten Monate sind abgerechnet.'}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {figures.months
                .filter((month) => figures.openMonths.includes(month.month))
                .map((month) => (
                  <MonthCheck
                    key={month.month}
                    figures={month}
                    checked={months.includes(month.month)}
                    onToggle={() => toggleMonth(month.month)}
                  />
                ))}
            </ul>
          )}
        </fieldset>

        <AmountField
          label="Fastopfer pro Monat"
          value={fastOffering}
          onChange={setFastOffering}
          hint={
            rechnung.fastOfferingCents > 0
              ? `${monatsWort} × ${formatAmount(fastCents === 'fehler' ? 0 : (fastCents ?? 0))} = CHF ${formatAmount(rechnung.fastOfferingCents)}.`
              : undefined
          }
        />

        <div>
          <AmountField label="Steuern verrechnen" value={tax} onChange={setTax} />

          {offeneJahre.length > 0 ? (
            <ul
              className="mt-2 space-y-1.5"
              aria-label="Steuerjahre, die noch nicht verrechnet sind"
            >
              {offeneJahre.map((steuerjahr) => (
                <DeductionYearCheck
                  key={steuerjahr.year}
                  titel={`Steuern ${steuerjahr.year}`}
                  totalCents={steuerjahr.taxCents}
                  figures={steuerjahr}
                  checked={taxYears.includes(steuerjahr.year)}
                  onToggle={() => toggleTaxYear(steuerjahr.year)}
                />
              ))}
            </ul>
          ) : null}

          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {creditHint({
              abzug: 'steuern',
              anteil: {
                availableCents: rechnung.availableTaxCreditCents,
                maxCents: rechnung.maxTaxCreditCents,
                appliedCents: rechnung.taxAppliedCents,
                credits: rechnung.taxCredits.map((credit) => ({
                  year: credit.taxYear,
                  amountCents: credit.amountCents,
                })),
              },
              wunschCents: taxCents === 'fehler' ? 0 : (taxCents ?? 0),
              angehakt: taxYears.length > 0,
              offen: offeneJahre.length > 0,
              hinterlegt: data.taxYears.some((steuerjahr) => steuerjahr.taxCents > 0),
              nachSteuern: false,
            })}
          </p>
        </div>

        <div>
          <AmountField label="Krankenkasse verrechnen" value={kasse} onChange={setKasse} />

          {offeneKassenJahre.length > 0 ? (
            <ul
              className="mt-2 space-y-1.5"
              aria-label="Jahre der Krankenkasse, die noch nicht verrechnet sind"
            >
              {offeneKassenJahre.map((jahr) => (
                <DeductionYearCheck
                  key={jahr.year}
                  titel={`Krankenkasse ${jahr.year}`}
                  totalCents={jahr.totalCents}
                  figures={jahr}
                  checked={kassenJahre.includes(jahr.year)}
                  onToggle={() => toggleKassenJahr(jahr.year)}
                />
              ))}
            </ul>
          ) : null}

          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {creditHint({
              abzug: 'krankenkasse',
              anteil: {
                availableCents: rechnung.availableHealthInsuranceCreditCents,
                maxCents: rechnung.maxHealthInsuranceCreditCents,
                appliedCents: rechnung.healthInsuranceAppliedCents,
                credits: rechnung.healthInsuranceCredits,
              },
              wunschCents: kassenCents === 'fehler' ? 0 : (kassenCents ?? 0),
              angehakt: kassenJahre.length > 0,
              offen: offeneKassenJahre.length > 0,
              hinterlegt: data.healthInsuranceYears.some((jahr) => jahr.totalCents > 0),
              nachSteuern: rechnung.taxAppliedCents > 0,
            })}
          </p>
        </div>

        <label className="block">
          <span className="mb-1 block text-sm font-medium">Bezahlt am</span>
          <input
            type="date"
            value={paidOn}
            onChange={(event) => setPaidOn(event.target.value)}
            className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-base dark:border-slate-700 dark:bg-slate-900"
          />
        </label>
      </form>
    </Modal>
  )
}

/** Ein Jahr mehr oder weniger in der Auswahl. */
function toggleYear(years: readonly number[], year: number): number[] {
  return years.includes(year) ? years.filter((item) => item !== year) : [...years, year]
}

/** Was die angehakten Jahre zusammen noch offen haben – fürs Feld, leer bei nichts. */
function openSumLabel(
  offene: readonly { year: number; openCents: number }[],
  angehakt: readonly number[],
): string {
  const summe = offene
    .filter((jahr) => angehakt.includes(jahr.year))
    .reduce((total, jahr) => total + jahr.openCents, 0)
  return summe > 0 ? formatAmount(summe) : ''
}

/** Was eine Zahlung aus einem Abzug nimmt – so, wie `creditHint` es braucht. */
interface CreditShare {
  availableCents: number
  maxCents: number
  appliedCents: number
  credits: readonly { year: number; amountCents: number }[]
}

const ABZUG_TEXTE = {
  steuern: {
    verrechnet: 'Alle hinterlegten Steuern sind verrechnet.',
    leer: 'Noch keine Steuern hinterlegt – unter „Steuern" eintragen.',
  },
  krankenkasse: {
    verrechnet: 'Alle hinterlegten Kosten der Krankenkasse sind verrechnet.',
    leer: 'Noch keine Krankenkasse hinterlegt – unter „Krankenkasse" eintragen.',
  },
} as const

/**
 * Was unter den Jahren der Steuern oder der Krankenkasse steht: woher das
 * Verrechnete stammt, und warum es weniger ist als eingetragen, wenn es
 * gedeckelt wurde.
 */
function creditHint({
  abzug,
  anteil,
  wunschCents,
  angehakt,
  offen,
  hinterlegt,
  nachSteuern,
}: {
  abzug: keyof typeof ABZUG_TEXTE
  anteil: CreditShare
  wunschCents: number
  angehakt: boolean
  offen: boolean
  /** Ob überhaupt etwas hinterlegt ist, auch schon ganz verrechnet. */
  hinterlegt: boolean
  /** Ob die Steuern schon einen Teil dessen nehmen, was die Zahlung trägt. */
  nachSteuern: boolean
}): string {
  if (!offen) return hinterlegt ? ABZUG_TEXTE[abzug].verrechnet : ABZUG_TEXTE[abzug].leer
  if (wunschCents === 0) {
    return 'Ein Jahr anhaken verrechnet alles, was dort noch offen ist. Ein Betrag von Hand kommt aus dem ältesten Jahr zuerst.'
  }

  const saetze: string[] = []

  // Mit angehakten Jahren sagen die Häkchen schon, woher es kommt. Von Hand
  // wählt die App das Jahr – das soll man sehen, bevor man bezahlt.
  if (!angehakt && anteil.credits.length > 0) {
    const teile = anteil.credits.map(
      (credit) => `${credit.year} (CHF ${formatAmount(credit.amountCents)})`,
    )
    const letzter = teile.pop()
    saetze.push(
      `Verrechnet wird aus ${teile.length > 0 ? `${teile.join(', ')} und ${letzter}` : letzter}.`,
    )
  }

  if (wunschCents > anteil.appliedCents) {
    saetze.push(
      anteil.maxCents < anteil.availableCents
        ? nachSteuern && anteil.maxCents === 0
          ? 'Die Steuern nehmen schon den ganzen Zehnten dieser Zahlung – der Betrag bleibt für die nächste stehen.'
          : `Diese Zahlung trägt ${nachSteuern ? 'nach den Steuern ' : ''}höchstens CHF ${formatAmount(anteil.maxCents)} – der Rest bleibt für die nächste stehen.`
        : angehakt
          ? `In den angehakten Jahren sind nur CHF ${formatAmount(anteil.availableCents)} offen.`
          : `Offen sind insgesamt nur CHF ${formatAmount(anteil.availableCents)}.`,
    )
  }

  return saetze.join(' ')
}

/**
 * Ein Jahr der Steuern oder der Krankenkasse zum Anhaken: woraus es besteht
 * und was davon noch offen ist.
 */
function DeductionYearCheck({
  titel,
  totalCents,
  figures,
  checked,
  onToggle,
}: {
  titel: string
  /** Die Summe der Einträge – wovon die 10 % gerechnet sind. */
  totalCents: number
  figures: { labels: readonly string[]; appliedCents: number; openCents: number }
  checked: boolean
  onToggle: () => void
}) {
  const herkunft = [
    figures.labels.join(', '),
    `10 % von ${formatAmount(totalCents)}`,
    figures.appliedCents > 0 ? `${formatAmount(figures.appliedCents)} schon verrechnet` : '',
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <li>
      <label className="flex min-h-12 items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-1.5 dark:border-slate-800 dark:bg-slate-900">
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          className="size-5 shrink-0 accent-brand-700"
        />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{titel}</span>
          {/* Umbrechen statt abschneiden: Hier steht, wovon die 10 % gerechnet
              sind. Und eine Zeile ohne Umbruch machte das Fenster breiter als
              den Bildschirm – das Raster des Fensters richtet sich nach ihr. */}
          <span className="block text-xs break-words text-slate-500 dark:text-slate-400">
            {herkunft}
          </span>
        </span>
        <span className="shrink-0 text-right font-semibold tabular-nums">
          {formatAmount(figures.openCents)}
        </span>
      </label>
    </li>
  )
}

/** Ein Monat zum Abhaken: Name, Einkommen, Zehnter. */
function MonthCheck({
  figures,
  checked,
  onToggle,
}: {
  figures: MonthFigures
  checked: boolean
  onToggle: () => void
}) {
  return (
    <li>
      <label className="flex min-h-12 items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 dark:border-slate-800 dark:bg-slate-900">
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          className="size-5 shrink-0 accent-brand-700"
        />
        <span className="min-w-0 flex-1 font-medium">{monthName(figures.month)}</span>
        <span className="shrink-0 text-xs tabular-nums text-slate-500 dark:text-slate-400">
          {formatAmount(figures.incomeCents)}
        </span>
        <span className="w-24 shrink-0 text-right font-semibold tabular-nums">
          {formatAmount(figures.tithingCents)}
        </span>
      </label>
    </li>
  )
}

/**
 * Die Kachel unter dem Formular: was zu überweisen ist, und woraus es
 * besteht. Sie steht im Fuss des Fensters und bleibt deshalb sichtbar,
 * während man oben die Monate anhakt.
 */
function PaymentSummary({
  rechnung,
  monatsWort,
  fastCents,
}: {
  rechnung: ReturnType<typeof computePayment>
  monatsWort: string
  fastCents: number | null | 'fehler'
}) {
  const jeMonat = fastCents === 'fehler' ? 0 : (fastCents ?? 0)

  return (
    <section className="rounded-xl bg-brand-800 p-3 text-white">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-white/70">Zu bezahlen</span>
        <span className="text-2xl font-bold tabular-nums">
          CHF {formatAmount(rechnung.totalCents)}
        </span>
      </div>

      <dl className="mt-2 space-y-1 border-t border-white/20 pt-2 text-xs tabular-nums">
        <Row label={`Zehnter (${monatsWort})`} value={rechnung.tithingCents} tone="soft" />
        <Row
          label={
            rechnung.taxCredits.length > 0
              ? `− Steuern ${yearListLabel(rechnung.taxCredits.map((credit) => credit.taxYear))} verrechnet`
              : '− Steuern verrechnet'
          }
          value={rechnung.taxAppliedCents}
          tone="soft"
        />
        <Row
          label={
            rechnung.healthInsuranceCredits.length > 0
              ? `− Krankenkasse ${yearListLabel(rechnung.healthInsuranceCredits.map((credit) => credit.year))} verrechnet`
              : '− Krankenkasse verrechnet'
          }
          value={rechnung.healthInsuranceAppliedCents}
          tone="soft"
        />
        <Row
          label={jeMonat > 0 ? `Fastopfer (${monatsWort} × ${formatAmount(jeMonat)})` : 'Fastopfer'}
          value={rechnung.fastOfferingCents}
          tone="soft"
        />
      </dl>
    </section>
  )
}

/** Eine Zeile im Fenster „Steuern" oder „Krankenkasse", so wie sie getippt wird. */
interface DeductionRow {
  label: string
  amount: string
  /** Eben mit „+ weiterer Betrag" angelegt – bekommt den Cursor. */
  neu?: boolean
}

/**
 * Die Steuern eines Jahres – ein Betrag je Zeile, etwa Bundessteuer und
 * Staats- und Gemeindesteuer. Verrechenbar ist ein Zehntel ihrer Summe.
 *
 * Wann das Guthaben daraus verrechnet wird, steht hier bewusst nicht: Das
 * entscheidet sich bei jeder Zahlung – oft erst im Jahr danach, wenn die
 * Steuerrechnung da ist.
 */
function TaxEditor({ data, onClose }: { data: FinanceYear; onClose: () => void }) {
  const save = useSaveTaxes(data.year)

  return (
    <DeductionEditor
      titel="Steuern"
      year={data.year}
      entries={data.taxEntries}
      appliedCents={data.taxYears.find((tax) => tax.year === data.year)?.appliedCents ?? 0}
      save={(entries) => save.mutateAsync({ entries })}
      beispiel="Bundessteuer"
      zeile="der Steuer"
      onClose={onClose}
      hinweise={[
        'Steuern mindern nicht die Zahlung, sondern das Einkommen, auf das der Zehnte gerechnet wird. Verrechnen lässt sich davon deshalb ein Zehntel – von der Summe aller Beträge dieses Jahres.',
        'Verrechnet wird beim Erfassen einer Zahlung, ganz oder in Teilen – auch mit einer Zahlung im Jahr danach, wenn die Steuerrechnung erst dann kommt.',
      ]}
    />
  )
}

/**
 * Die Kosten der Krankenkasse eines Jahres – gebaut wie die Steuern: ein
 * Betrag je Zeile, etwa die Prämien und die Franchise, und verrechenbar ist
 * ein Zehntel ihrer Summe, wann, das entscheidet sich bei der Zahlung.
 */
function HealthInsuranceEditor({ data, onClose }: { data: FinanceYear; onClose: () => void }) {
  const save = useSaveHealthInsurance(data.year)

  return (
    <DeductionEditor
      titel="Krankenkasse"
      year={data.year}
      entries={data.healthInsuranceEntries}
      appliedCents={
        data.healthInsuranceYears.find((kasse) => kasse.year === data.year)?.appliedCents ?? 0
      }
      save={(entries) => save.mutateAsync({ entries })}
      beispiel="Prämien"
      zeile="des Betrags"
      onClose={onClose}
      hinweise={[
        'Die Kosten der Krankenkasse mindern wie die Steuern nicht die Zahlung, sondern das Einkommen, auf das der Zehnte gerechnet wird. Verrechnen lässt sich davon deshalb ein Zehntel – von der Summe aller Beträge dieses Jahres.',
        'Verrechnet wird beim Erfassen einer Zahlung, ganz oder in Teilen – auch mit einer Zahlung im Jahr danach.',
      ]}
    />
  )
}

/**
 * Das Fenster für die Beträge eines Abzugs – der Steuern oder der
 * Krankenkasse. Es speichert von selbst, und das Jahr als Ganzes: Was nicht
 * mehr dasteht, ist gelöscht.
 */
function DeductionEditor({
  titel,
  year,
  entries: bestehend,
  appliedCents: verrechnet,
  save,
  beispiel,
  zeile,
  hinweise,
  onClose,
}: {
  /** „Steuern" oder „Krankenkasse" – Titel des Fensters und der Summe. */
  titel: string
  year: number
  /** Was schon gespeichert ist, in seiner Reihenfolge. */
  entries: readonly { label: string; amountCents: number }[]
  /** Was Zahlungen aus diesem Jahr schon verrechnet haben. */
  appliedCents: number
  save: (entries: { label: string; amountCents: number }[]) => Promise<unknown>
  /** Eine Bezeichnung als Beispiel im leeren Feld. */
  beispiel: string
  /** Wie eine Zeile für den Bildschirmleser heisst: „Bezeichnung der Steuer". */
  zeile: string
  hinweise: readonly string[]
  onClose: () => void
}) {
  // Eine Zeile steht immer da: Wer das Fenster öffnet, will einen Betrag
  // eintragen und nicht zuerst eine Zeile anlegen.
  const [rows, setRows] = useState<DeductionRow[]>(() => {
    const zeilen = bestehend.map((entry) => ({
      label: entry.label,
      amount: formatAmount(entry.amountCents),
    }))
    return zeilen.length > 0 ? zeilen : [{ label: '', amount: '' }]
  })

  /** Die Zeilen, wie sie gespeichert würden – oder null bei Unlesbarem. */
  const entries = useMemo(() => {
    const result: { label: string; amountCents: number }[] = []

    for (const row of rows) {
      const cents = readAmount(row.amount)
      if (cents === 'fehler') return null
      // Ohne Betrag kein Eintrag – eine Bezeichnung allein wird nicht
      // gespeichert. Eine ausdrückliche 0 bleibt, wie beim Einkommen.
      if (cents === null) continue
      result.push({ label: row.label.trim(), amountCents: cents })
    }

    return result
  }, [rows])

  const autosave = useAutosave(
    { entries },
    async (stand) => {
      if (!stand.entries) return
      await save(stand.entries)
    },
    { savable: (stand) => stand.entries !== null },
  )

  const summe = entries?.reduce((total, entry) => total + entry.amountCents, 0) ?? 0

  function updateRow(index: number, patch: Partial<DeductionRow>) {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  }

  function removeRow(index: number) {
    setRows((current) => {
      const rest = current.filter((_, i) => i !== index)
      return rest.length > 0 ? rest : [{ label: '', amount: '' }]
    })
  }

  return (
    <Modal
      onClose={onClose}
      label={`${titel} ${year}`}
      header={
        <>
          <span className="text-sm font-semibold">
            {titel} {year}
          </span>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {saveStateLabel(autosave.state, entries === null ? 'Betrag nicht lesbar' : undefined)}
            </span>
            <ModalCloseButton onClick={onClose} label="Fenster schliessen" />
          </div>
        </>
      }
      footer={
        summe > 0 || verrechnet > 0 ? (
          <dl className="space-y-1 text-sm tabular-nums">
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500 dark:text-slate-400">
                {titel} {year}
              </dt>
              <dd>{formatAmount(summe)}</dd>
            </div>
            <div className="flex justify-between gap-3 font-semibold">
              <dt>Verrechenbar (10 %)</dt>
              <dd>{formatAmount(deductionCreditFor(summe))}</dd>
            </div>
            {verrechnet > 0 ? (
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500 dark:text-slate-400">davon schon verrechnet</dt>
                <dd>{formatAmount(verrechnet)}</dd>
              </div>
            ) : null}
          </dl>
        ) : null
      }
    >
      <div className="space-y-3">
        {rows.map((row, index) => (
          <div key={index} className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <div className="mb-2 flex gap-2">
              <input
                value={row.label}
                onChange={(event) => updateRow(index, { label: event.target.value })}
                placeholder={`Bezeichnung, z. B. ${beispiel}`}
                aria-label={`Bezeichnung ${zeile}`}
                // Mehr nimmt der Server nicht an – und ein Autospeichern, das
                // immer wieder abgewiesen wird, speichert gar nichts mehr.
                maxLength={60}
                autoFocus={row.neu || (bestehend.length === 0 && index === 0)}
                className="min-h-12 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-base outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/40 dark:border-slate-700 dark:bg-slate-900"
              />
              {rows.length > 1 || row.label || row.amount ? (
                <button
                  type="button"
                  onClick={() => removeRow(index)}
                  className="shrink-0 px-2 text-slate-400"
                  aria-label={row.label ? `${row.label} entfernen` : 'Betrag entfernen'}
                >
                  ✕
                </button>
              ) : null}
            </div>
            <input
              value={row.amount}
              onChange={(event) => updateRow(index, { amount: event.target.value })}
              inputMode="decimal"
              placeholder="0.00"
              aria-label={row.label ? `Betrag ${row.label}` : 'Betrag'}
              className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-right text-lg tabular-nums outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/40 dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
        ))}

        <button
          type="button"
          onClick={() => setRows((current) => [...current, { label: '', amount: '', neu: true }])}
          className="text-left text-sm font-medium text-brand-700 dark:text-brand-400"
        >
          + weiterer Betrag
        </button>

        {hinweise.map((hinweis) => (
          <p key={hinweis} className="text-xs text-slate-500 dark:text-slate-400">
            {hinweis}
          </p>
        ))}
      </div>
    </Modal>
  )
}
