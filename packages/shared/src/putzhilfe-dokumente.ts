import type { DokBlock, Dokument, DokZeile } from './dokument.js'
import { formatAmount } from './documents.js'
import { monthName } from './finance.js'
import { formatDate } from './haus.js'
import {
  AUSWEIS_LABELS,
  EINSATZ_ART_LABELS,
  ausweisPflicht,
  formatAhvNummer,
  formatIban,
  formatSatz,
  formatStunden,
  lohnsatzAm,
  ortOhnePlz,
  stundenlohnAufschluesseln,
  vollerName,
  type Angestellte,
  type Arbeitgeber,
  type Jahresauswertung,
  type Monatsabrechnung,
  type PersonKopf,
  type Posten,
  type SaetzeFuerJahr,
} from './putzhilfe.js'

/**
 * Die Schriftstücke der Putzhilfe. Was darin steht, steht nur hier – die
 * Druckansicht im Browser und das PDF in der Ablage zeigen beide dasselbe
 * Dokument (siehe dokument.ts).
 */

const CHF = (cents: number) => formatAmount(cents)
const MINUS = (cents: number) => `– ${formatAmount(cents)}`

function adresse(zeilen: (string | null | undefined)[]): string[] {
  return zeilen.filter((zeile): zeile is string => Boolean(zeile && zeile.trim()))
}

function arbeitgeberZeilen(ag: Arbeitgeber): string[] {
  return adresse([ag.name, ag.strasse, ag.plzOrt, ag.telefon ? `Tel. ${ag.telefon}` : null])
}

function personZeilen(person: Pick<PersonKopf, 'vorname' | 'nachname' | 'strasse' | 'plzOrt'>): string[] {
  return adresse([vollerName(person), person.strasse, person.plzOrt])
}

function satzText(posten: Posten): string {
  return posten.millipercent === null ? '' : `${formatSatz(posten.millipercent)} %`
}

function postenLabel(posten: Posten): string {
  return posten.basis ? `${posten.label} (${formatSatz(posten.millipercent ?? 0)} % ${posten.basis})` : posten.label
}

function ferienText(wochen: number, millipercent: number): string {
  return `${wochen} Wochen pro Jahr, abgegolten mit ${formatSatz(millipercent)} % Zuschlag auf jedem Lohn`
}

function vavText(ag: Arbeitgeber): string {
  const nummer = ag.abrechnungsnummer ? `, Abrechnungsnummer ${ag.abrechnungsnummer}` : ''
  return (
    'Abgerechnet im vereinfachten Abrechnungsverfahren mit Unfallversicherung (VAVplus) ' +
    `der Ausgleichskasse des Kantons Bern${nummer}. Mit dem Abzug der Quellensteuer ist die ` +
    'Einkommenssteuer auf diesem Lohn abgegolten; die Ausgleichskasse stellt nach Jahresende ' +
    'eine Bestätigung über den Abzug aus.'
  )
}

/** Die Zeilen „Lohn" bis „Auszahlung" – auf der Abrechnung und in der Vorschau gleich. */
export function lohnZeilen(a: Monatsabrechnung): DokZeile[] {
  const zeilen: DokZeile[] = []
  for (const zeile of a.lohnZeilen) {
    zeilen.push({
      zellen: [
        `${zeile.inklFerien ? 'Lohn inkl. Ferien' : 'Grundlohn'}, ${formatStunden(zeile.minuten)} Std.`,
        `à ${CHF(zeile.satzCents)}`,
        CHF(zeile.cents),
      ],
    })
  }
  if (a.ferienZuschlagCents > 0) {
    zeilen.push({
      zellen: ['Ferienentschädigung', `${formatSatz(a.ferienMillipercent)} %`, CHF(a.ferienZuschlagCents)],
    })
  }
  if (a.ferienImAnsatzCents > 0) {
    zeilen.push({
      zellen: [
        'darin Ferienentschädigung',
        `${formatSatz(a.ferienMillipercent)} %`,
        `(${CHF(a.ferienImAnsatzCents)})`,
      ],
      stil: 'gedaempft',
    })
  }
  zeilen.push({ zellen: ['Bruttolohn', '', CHF(a.bruttoCents)], stil: 'stark', linie: true })
  for (const posten of a.abzuege) {
    zeilen.push({ zellen: [posten.label, satzText(posten), MINUS(posten.cents)] })
  }
  zeilen.push({ zellen: ['Total Abzüge', '', MINUS(a.abzuegeCents)], linie: true })
  if (a.spesenCents > 0) {
    zeilen.push({ zellen: ['Nettolohn', '', CHF(a.nettoCents)], stil: 'stark', linie: true })
    zeilen.push({ zellen: ['Spesen (Auslagenersatz)', '', `+ ${CHF(a.spesenCents)}`] })
    zeilen.push({ zellen: ['Auszahlung', '', CHF(a.auszahlungCents)], stil: 'stark', linie: true })
  } else {
    zeilen.push({ zellen: ['Auszahlung (Nettolohn)', '', CHF(a.auszahlungCents)], stil: 'stark', linie: true })
  }
  return zeilen
}

// ------------------------------------------------------- Lohnabrechnung

export function lohnabrechnungTitel(a: Pick<Monatsabrechnung, 'year' | 'month'>, person: PersonKopf): string {
  return `Lohnabrechnung ${monthName(a.month)} ${a.year} – ${vollerName(person)}`
}

/**
 * Die Lohnabrechnung eines Monats, wie sie Art. 29 NAV Hausdienst verlangt:
 * Lohn mit allen Abzügen und Zuschlägen, dazu Ferien und Überstunden.
 */
export function lohnabrechnungDokument(params: {
  abrechnung: Monatsabrechnung
  arbeitgeber: Arbeitgeber
  person: PersonKopf
  /** Datum der Abrechnung (ISO). */
  datum: string
}): Dokument {
  const { abrechnung: a, arbeitgeber: ag, person } = params
  const mitNotiz = a.einsaetze.some((einsatz) => einsatz.notiz)

  const angaben: DokZeile[] = [
    { zellen: ['AHV-Nummer', person.ahvNummer ? formatAhvNummer(person.ahvNummer) : '–'] },
    ...(person.geburtsdatum ? [{ zellen: ['Geburtsdatum', formatDate(person.geburtsdatum)] }] : []),
    { zellen: ['Ferien', ferienText(a.ferienWochen, a.ferienMillipercent)] },
    ...(person.iban ? [{ zellen: ['Auszahlung auf', formatIban(person.iban)] }] : []),
  ]

  const einsatzZeilen: DokZeile[] = a.einsaetze.map((einsatz) => ({
    zellen: [
      formatDate(einsatz.datum),
      EINSATZ_ART_LABELS[einsatz.art],
      ...(mitNotiz ? [einsatz.notiz] : []),
      formatStunden(einsatz.minuten),
    ],
  }))
  einsatzZeilen.push({
    zellen: ['Total', '', ...(mitNotiz ? [''] : []), formatStunden(a.minuten)],
    stil: 'stark',
    linie: true,
  })

  const hinweise = [
    vavText(ag),
    `Ferien: Der Ferienlohn ist mit dem Zuschlag von ${formatSatz(a.ferienMillipercent)} % abgegolten; ` +
      'die Ferien werden ohne weiteren Lohn bezogen. Alle Stunden sind im Stundenlohn abgerechnet; ' +
      'es bestehen keine Überstunden.',
    a.nbuPflichtig
      ? 'Versichert gegen Berufs- und Nichtberufsunfälle (Solida, über VAVplus).'
      : 'Versichert gegen Berufsunfälle und Unfälle auf dem Arbeitsweg (Solida, über VAVplus). ' +
        'Bei einem Pensum unter 8 Stunden pro Woche sind Nichtberufsunfälle nicht über die Arbeitgeberin versichert.',
  ]

  return {
    titel: lohnabrechnungTitel(a, person),
    fuss: `Lohnabrechnung ${monthName(a.month)} ${a.year} · ${vollerName(person)}`,
    bloecke: [
      { typ: 'kopf', links: arbeitgeberZeilen(ag), rechts: personZeilen(person) },
      {
        typ: 'titel',
        text: `Lohnabrechnung ${monthName(a.month)} ${a.year}`,
        unter: `${ortOhnePlz(ag.plzOrt) || 'Datum'}, ${formatDate(params.datum)}`,
      },
      {
        typ: 'tabelle',
        ohneKopf: true,
        spalten: [
          { text: '', anteil: 2 },
          { text: '', anteil: 5 },
        ],
        zeilen: angaben,
      },
      { typ: 'ueberschrift', text: 'Einsätze' },
      {
        typ: 'tabelle',
        spalten: [
          { text: 'Datum', anteil: 2 },
          { text: 'Art', anteil: 3 },
          ...(mitNotiz ? [{ text: 'Bemerkung', anteil: 4 }] : []),
          { text: 'Stunden', anteil: 2, rechts: true },
        ],
        zeilen: einsatzZeilen,
      },
      { typ: 'ueberschrift', text: 'Lohn' },
      {
        typ: 'tabelle',
        spalten: [
          { text: '', anteil: 6 },
          { text: 'Ansatz', anteil: 2, rechts: true },
          { text: 'CHF', anteil: 2, rechts: true },
        ],
        zeilen: lohnZeilen(a),
      },
      ...hinweise.map((text): DokBlock => ({ typ: 'absatz', text, stil: 'klein' })),
    ],
  }
}

// ------------------------------------------------------ Jahresabrechnung

export function jahresabrechnungTitel(year: number, person: PersonKopf): string {
  return `Jahresabrechnung ${year} – ${vollerName(person)}`
}

/**
 * Das Jahr in einem Dokument: die Löhne je Monat, die Zahlen für den
 * Lohnausweis, die Lohnmeldung an die AKB und die Rechnung, die darauf folgt.
 */
export function jahresabrechnungDokument(params: {
  auswertung: Jahresauswertung
  arbeitgeber: Arbeitgeber
  person: PersonKopf
  datum: string
}): Dokument {
  const { auswertung: j, arbeitgeber: ag, person } = params
  const s = j.summe
  const beitraege = s.abzug.ahv + s.abzug.alv + s.abzug.nbu

  const monatsZeilen: DokZeile[] = j.monate
    .filter((m) => m.abrechnung !== null)
    .map((m) => {
      const a = m.abrechnung as Monatsabrechnung
      const stand =
        m.status === 'bezahlt'
          ? `bezahlt ${formatDate(m.abschluss?.bezahltAm ?? '')}`
          : m.status === 'abgeschlossen'
            ? 'abgeschlossen'
            : 'offen'
      return {
        zellen: [
          monthName(m.month),
          formatStunden(a.minuten),
          CHF(a.bruttoCents),
          CHF(a.abzuegeCents),
          CHF(a.auszahlungCents),
          stand,
        ],
      }
    })
  monatsZeilen.push({
    zellen: ['Total', formatStunden(s.minuten), CHF(s.bruttoCents), CHF(s.abzuegeCents), CHF(s.auszahlungCents), ''],
    stil: 'stark',
    linie: true,
  })

  const lohnausweis: DokZeile[] = [
    { zellen: ['1', 'Lohn (inkl. Ferienentschädigung)', CHF(s.bruttoCents)] },
    { zellen: ['8', 'Bruttolohn total', CHF(s.bruttoCents)], stil: 'stark' },
    { zellen: ['9', 'Beiträge AHV/IV/EO/ALV/NBUV', MINUS(beitraege)] },
    { zellen: ['11', 'Nettolohn', CHF(s.bruttoCents - beitraege)], stil: 'stark', linie: true },
    { zellen: ['12', 'Quellensteuerabzug (vereinfachtes Verfahren)', CHF(s.abzug.qst)] },
    ...(s.spesenCents > 0
      ? [{ zellen: ['13.1.2', 'Effektive Spesen, übrige (Auslagenersatz)', CHF(s.spesenCents)] }]
      : []),
  ]

  const zeitraum = j.von && j.bis ? `${formatDate(j.von)} – ${formatDate(j.bis)}` : '–'

  const akbZeilen: DokZeile[] = j.akb.posten.map((posten) => ({
    zellen: [postenLabel(posten), posten.basis ? '' : satzText(posten), CHF(posten.cents)],
  }))
  akbZeilen.push({ zellen: ['Erwartete Rechnung der AKB', '', CHF(j.akb.totalCents)], stil: 'stark', linie: true })
  akbZeilen.push({ zellen: ['Beiseitegelegt aus den Monaten', '', CHF(s.rueckstellungCents)] })
  akbZeilen.push({
    zellen: ['Differenz aus der Rundung', '', CHF(j.differenzCents)],
    stil: 'gedaempft',
  })

  const kostenZeilen: DokZeile[] = [
    { zellen: ['Bruttolohn', CHF(s.bruttoCents)] },
    ...(s.spesenCents > 0 ? [{ zellen: ['Spesen', CHF(s.spesenCents)] }] : []),
    { zellen: ['Beiträge der Arbeitgeberin (AHV, ALV, FAK, Verwaltung, BU)', CHF(s.arbeitgeberCents)] },
    {
      zellen: ['Kosten total', CHF(s.bruttoCents + s.spesenCents + s.arbeitgeberCents)],
      stil: 'stark',
      linie: true,
    },
  ]

  const offen = j.offeneMonate.length
  const bloecke: DokBlock[] = [
    { typ: 'kopf', links: arbeitgeberZeilen(ag), rechts: personZeilen(person) },
    {
      typ: 'titel',
      text: `Jahresabrechnung ${j.year}`,
      unter: `${vollerName(person)} · erstellt am ${formatDate(params.datum)}`,
    },
    ...(offen > 0
      ? [
          {
            typ: 'absatz' as const,
            stil: 'stark' as const,
            text: `Noch nicht abgeschlossen: ${j.offeneMonate.map(monthName).join(', ')}. Die Zahlen können sich noch ändern.`,
          },
        ]
      : []),
    {
      typ: 'tabelle',
      ohneKopf: true,
      spalten: [
        { text: '', anteil: 2 },
        { text: '', anteil: 5 },
      ],
      zeilen: [
        { zellen: ['AHV-Nummer', person.ahvNummer ? formatAhvNummer(person.ahvNummer) : '–'] },
        ...(person.geburtsdatum ? [{ zellen: ['Geburtsdatum', formatDate(person.geburtsdatum)] }] : []),
        { zellen: ['Beschäftigt', zeitraum] },
        { zellen: ['Ferien', ferienText(person.ferienWochen, j.monate.find((m) => m.abrechnung)?.abrechnung?.ferienMillipercent ?? 0)] },
      ],
    },
    { typ: 'ueberschrift', text: 'Löhne nach Monat' },
    {
      typ: 'tabelle',
      spalten: [
        { text: 'Monat', anteil: 3 },
        { text: 'Std.', anteil: 2, rechts: true },
        { text: 'Brutto', anteil: 3, rechts: true },
        { text: 'Abzüge', anteil: 3, rechts: true },
        { text: 'Auszahlung', anteil: 3, rechts: true },
        { text: 'Stand', anteil: 4 },
      ],
      zeilen: monatsZeilen,
    },
    { typ: 'ueberschrift', text: 'Lohnbescheinigung – Angaben nach Lohnausweis (Formular 11)' },
    {
      typ: 'tabelle',
      spalten: [
        { text: 'Ziffer', anteil: 1 },
        { text: '', anteil: 6 },
        { text: 'CHF', anteil: 2, rechts: true },
      ],
      zeilen: lohnausweis,
    },
    {
      typ: 'absatz',
      stil: 'klein',
      text:
        'Ziffer 15, Bemerkungen: Abgerechnet im vereinfachten Abrechnungsverfahren nach Art. 2 BGSA. ' +
        'Die Quellensteuer von 5 % ist über die Ausgleichskasse des Kantons Bern abgerechnet; sie stellt ' +
        'die Bestätigung über den Steuerabzug aus. Mit dem Abzug ist die Einkommenssteuer auf diesem Lohn abgegolten.',
    },
    { typ: 'ueberschrift', text: 'Lohnmeldung an die Ausgleichskasse' },
    {
      typ: 'tabelle',
      ohneKopf: true,
      spalten: [
        { text: '', anteil: 3 },
        { text: '', anteil: 5 },
      ],
      zeilen: [
        {
          zellen: [
            'Arbeitgeberin',
            `${ag.name}${ag.abrechnungsnummer ? `, Abrechnungsnr. ${ag.abrechnungsnummer}` : ''}`,
          ],
        },
        { zellen: ['Arbeitnehmerin', vollerName(person)] },
        { zellen: ['AHV-Nummer', person.ahvNummer ? formatAhvNummer(person.ahvNummer) : '–'] },
        ...(person.geburtsdatum ? [{ zellen: ['Geburtsdatum', formatDate(person.geburtsdatum)] }] : []),
        { zellen: ['Beschäftigungsdauer', zeitraum] },
        { zellen: ['AHV-pflichtiger Bruttolohn', `CHF ${CHF(s.bruttoCents)}`], stil: 'stark' },
      ],
    },
    {
      typ: 'absatz',
      stil: 'klein',
      text: `Einzureichen bis 30. Januar ${j.year + 1}. Die Rechnung der Ausgleichskasse ist innert 30 Tagen zu bezahlen.`,
    },
    { typ: 'ueberschrift', text: 'Erwartete Rechnung der Ausgleichskasse' },
    {
      typ: 'tabelle',
      spalten: [
        { text: '', anteil: 7 },
        { text: 'Satz', anteil: 2, rechts: true },
        { text: 'CHF', anteil: 2, rechts: true },
      ],
      zeilen: akbZeilen,
    },
    { typ: 'ueberschrift', text: 'Kosten der Arbeitgeberin' },
    {
      typ: 'tabelle',
      ohneKopf: true,
      spalten: [
        { text: '', anteil: 7 },
        { text: '', anteil: 2, rechts: true },
      ],
      zeilen: kostenZeilen,
    },
  ]

  return {
    titel: jahresabrechnungTitel(j.year, person),
    fuss: `Jahresabrechnung ${j.year} · ${vollerName(person)}`,
    bloecke,
  }
}

// -------------------------------------------------------- Arbeitsvertrag

export function arbeitsvertragTitel(person: Pick<Angestellte, 'vorname' | 'nachname'>): string {
  return `Arbeitsvertrag – ${vollerName(person)}`
}

/**
 * Der Arbeitsvertrag für eine Hausangestellte im Stundenlohn.
 *
 * Er stützt sich auf den Normalarbeitsvertrag für den Hausdienst des Kantons
 * Bern (NAV Hausdienst, BSG 222.153.22) und weicht schriftlich ab, wo dieser
 * für ein paar Stunden pro Woche nicht passt – so, wie es Art. 3 NAV erlaubt:
 *
 * - Krankentaggeld: Der NAV verlangt eine Versicherung, sonst schuldet die
 *   Arbeitgeberin selbst 80 % des Lohns bis zu 720 Tage (Art. 35 und 36).
 *   Für eine Putzhilfe mit ein, zwei Stunden ist das ausgeschlossen; es gilt
 *   die Lohnfortzahlung nach Art. 31 NAV.
 * - Nebenbeschäftigung: Der NAV verlangt dafür eine schriftliche Bewilligung
 *   (Art. 7). Eine Putzhilfe arbeitet in mehreren Haushalten.
 *
 * Die Kündigungsfristen folgen dem NAV (Art. 10), nicht dem OR.
 */
/** Freitext aus den Stammdaten ohne Schlusspunkt, damit er mitten im Satz stehen kann. */
function ohnePunkt(text: string): string {
  return text.trim().replace(/[.\s]+$/, '')
}

export function arbeitsvertragDokument(params: {
  arbeitgeber: Arbeitgeber
  person: Angestellte
  saetze: SaetzeFuerJahr
  datum: string
}): Dokument {
  const { arbeitgeber: ag, person, saetze } = params
  const name = vollerName(person)
  const stichtag = params.datum > person.eintritt ? params.datum : person.eintritt
  const satz = lohnsatzAm(person.lohnsaetze, stichtag)
  const lohn = satz
    ? stundenlohnAufschluesseln(satz, person.ferienWochen, saetze.saetze, person.nbuPflichtig)
    : null

  const bloecke: DokBlock[] = []
  let nummer = 0
  const abschnitt = (titel: string, ...absaetze: (string | DokBlock)[]) => {
    nummer += 1
    bloecke.push({ typ: 'ueberschrift', text: `${nummer}. ${titel}` })
    for (const absatz of absaetze) {
      bloecke.push(typeof absatz === 'string' ? { typ: 'absatz', text: absatz } : absatz)
    }
  }

  const agAdresse = [ag.strasse, ag.plzOrt].filter(Boolean).join(', ')
  const anAdresse = [person.strasse, person.plzOrt].filter(Boolean).join(', ')
  const anAngaben = [
    anAdresse,
    person.geburtsdatum ? `geboren am ${formatDate(person.geburtsdatum)}` : '',
    person.ahvNummer ? `AHV-Nr. ${formatAhvNummer(person.ahvNummer)}` : '',
  ]
    .filter(Boolean)
    .join(', ')

  bloecke.push(
    { typ: 'titel', text: 'Arbeitsvertrag', unter: 'für Hausangestellte im Stundenlohn' },
    { typ: 'absatz', text: 'zwischen' },
    { typ: 'absatz', stil: 'stark', text: `${ag.name}${agAdresse ? `, ${agAdresse}` : ''}` },
    { typ: 'absatz', text: '– nachfolgend Arbeitgeberin genannt –' },
    { typ: 'absatz', text: 'und' },
    { typ: 'absatz', stil: 'stark', text: `${name}${anAngaben ? `, ${anAngaben}` : ''}` },
    { typ: 'absatz', text: '– nachfolgend Arbeitnehmerin genannt –' },
  )

  abschnitt(
    'Beginn und Dauer',
    `Das Arbeitsverhältnis beginnt am ${formatDate(person.eintritt)} und wird auf unbestimmte Zeit abgeschlossen.`,
  )

  abschnitt(
    'Tätigkeit und Arbeitsort',
    person.taetigkeit,
    `Arbeitsort ist der Haushalt der Arbeitgeberin${agAdresse ? ` an der ${agAdresse}` : ''}.`,
  )

  abschnitt(
    'Arbeitszeit',
    'Die Arbeitnehmerin arbeitet nach Bedarf der Arbeitgeberin. Die Einsätze werden laufend vereinbart: Die ' +
      'Arbeitgeberin fragt einen Termin an, und die Arbeitnehmerin ist frei, ihn anzunehmen oder abzulehnen. ' +
      'Mit ihrer Zusage ist der Einsatz vereinbart.',
    `Als Richtwert ist ein Pensum von ${ohnePunkt(person.pensum)} vorgesehen${
      ohnePunkt(person.einsatzzeiten) ? `, in der Regel ${ohnePunkt(person.einsatzzeiten)}` : ''
    }. Ein Anspruch auf eine bestimmte Anzahl Stunden oder Einsätze besteht nicht.`,
    'Die Arbeitgeberin kann einen vereinbarten Einsatz bis spätestens am Vortag absagen, etwa wegen Abwesenheit ' +
      'oder wenn keine Arbeit anfällt. Für einen rechtzeitig abgesagten Einsatz wird kein Lohn bezahlt. Sagt sie ' +
      'später ab, wird die vereinbarte Zeit bezahlt (Art. 324 OR), es sei denn, die Parteien vereinbaren einen ' +
      'Ersatztermin. Kann die Arbeitnehmerin einen zugesagten Einsatz nicht wahrnehmen, meldet sie dies so früh ' +
      'wie möglich.',
    'Die Arbeitgeberin hält die geleisteten Stunden fest. Die Arbeitnehmerin erhält mit jeder Lohnabrechnung ' +
      'eine Aufstellung ihrer Einsätze.',
  )

  abschnitt(
    'Probezeit',
    person.probezeitMonate > 0
      ? `Die Probezeit beträgt ${person.probezeitMonate === 1 ? 'einen Monat' : `${person.probezeitMonate} Monate`}. ` +
          'Während der Probezeit kann das Arbeitsverhältnis von beiden Seiten jederzeit mit einer Frist von ' +
          'sieben Tagen gekündigt werden.'
      : 'Es wird keine Probezeit vereinbart.',
  )

  const lohnTabelle: DokBlock | null = lohn
    ? {
        typ: 'tabelle',
        spalten: [
          { text: `Pro Stunde (Sätze ${saetze.saetze.year})`, anteil: 6 },
          { text: 'CHF', anteil: 2, rechts: true },
        ],
        zeilen: [
          { zellen: ['Grundlohn', CHF(lohn.grundlohnCents)] },
          {
            zellen: [`Ferienentschädigung ${formatSatz(lohn.ferienMillipercent)} %`, CHF(lohn.ferienCents)],
          },
          { zellen: ['Bruttolohn pro Stunde', CHF(lohn.bruttoCents)], stil: 'stark', linie: true },
          ...lohn.abzuege.map((posten) => ({
            zellen: [`${posten.label} ${satzText(posten)}`, MINUS(posten.cents)],
          })),
          { zellen: ['Nettolohn pro Stunde, ungefähr', CHF(lohn.nettoCents)], stil: 'stark', linie: true },
        ],
      }
    : null

  abschnitt(
    'Lohn',
    satz?.inklFerien
      ? `Die Arbeitnehmerin erhält einen Stundenlohn von CHF ${CHF(satz.betragCents)} brutto, die Ferienentschädigung eingeschlossen. Er setzt sich wie folgt zusammen:`
      : `Die Arbeitnehmerin erhält einen Stundenlohn von CHF ${CHF(satz?.betragCents ?? 0)} brutto, zuzüglich Ferienentschädigung. Daraus ergibt sich:`,
    ...(lohnTabelle ? [lohnTabelle] : []),
    'Die Abzüge richten sich nach den jeweils gültigen gesetzlichen Ansätzen; massgebend ist die monatliche ' +
      'Lohnabrechnung. Mit dem Stundenlohn ist der ganze Lohnanspruch abgegolten; ein 13. Monatslohn wird nicht ausgerichtet.',
    `Der Lohn wird monatlich abgerechnet und spätestens am Ende des Monats ${
      person.iban ? `auf das Konto der Arbeitnehmerin (IBAN ${formatIban(person.iban)}) ` : 'auf das Konto der Arbeitnehmerin '
    }überwiesen. Mit jeder Zahlung erhält sie eine schriftliche Lohnabrechnung.`,
  )

  abschnitt(
    'Ferien',
    `Die Arbeitnehmerin hat Anspruch auf ${person.ferienWochen} Wochen Ferien pro Kalenderjahr. Weil sie nach ` +
      `Stunden und unregelmässig arbeitet, wird der Ferienlohn mit einem Zuschlag von ${formatSatz(
        lohn?.ferienMillipercent ?? 0,
      )} % laufend mit jedem Lohn ausbezahlt und auf jeder Lohnabrechnung gesondert ausgewiesen. ` +
      'Die Ferien sind tatsächlich zu beziehen; die Arbeitnehmerin spricht sie rechtzeitig mit der Arbeitgeberin ab. ' +
      'Während der Ferien wird kein weiterer Lohn ausgerichtet.',
  )

  abschnitt(
    'Verhinderung an der Arbeit',
    'Ist die Arbeitnehmerin ohne eigenes Verschulden an der Arbeit verhindert, etwa wegen Krankheit, Unfall ' +
      'oder Schwangerschaft, richtet sich die Lohnfortzahlung nach Art. 31 und 32 des Normalarbeitsvertrags für ' +
      'den Hausdienst des Kantons Bern (NAV Hausdienst). Massgebend ist der durchschnittliche Lohn der letzten ' +
      'zwölf Monate, bei kürzerer Dauer der bisherigen Monate.',
    'Auf Wunsch der Arbeitnehmerin und im gegenseitigen Einverständnis verzichten die Parteien auf eine ' +
      'Krankentaggeldversicherung. Die Pflicht zu deren Abschluss nach Art. 35 Abs. 3 Bst. b und Art. 36 ' +
      'NAV Hausdienst wird ausdrücklich wegbedungen. Die Arbeitnehmerin nimmt zur Kenntnis, dass sie bei ' +
      'längerer Krankheit nach Ablauf der Lohnfortzahlung keinen Lohnersatz erhält.',
    'Eine Arbeitsunfähigkeit meldet die Arbeitnehmerin sofort. Dauert sie länger als drei Arbeitstage, legt ' +
      'sie ein Arztzeugnis vor. Soweit sie obligatorisch gegen die Folgen der Verhinderung versichert ist, ' +
      'etwa bei Unfall oder Mutterschaft, gilt Art. 324b OR; die Mutterschaftsentschädigung richtet sich nach ' +
      'dem Erwerbsersatzgesetz.',
  )

  abschnitt(
    'Sozialversicherungen und Quellensteuer',
    'Die Arbeitgeberin rechnet den Lohn im vereinfachten Abrechnungsverfahren mit Unfallversicherung (VAVplus) ' +
      `bei der Ausgleichskasse des Kantons Bern ab${
        ag.abrechnungsnummer ? ` (Abrechnungsnummer ${ag.abrechnungsnummer})` : ''
      }. Darin enthalten sind AHV/IV/EO, Arbeitslosenversicherung, Familienausgleichskasse, die ` +
      'Unfallversicherung nach UVG und die Quellensteuer von 5 %. Die Anteile der Arbeitnehmerin werden vom Lohn abgezogen.',
    person.nbuPflichtig
      ? 'Die Arbeitnehmerin ist gegen Berufs- und Nichtberufsunfälle versichert. Die Prämie für Berufsunfälle ' +
          'trägt die Arbeitgeberin, die für Nichtberufsunfälle wird vom Lohn abgezogen.'
      : 'Die Arbeitnehmerin ist gegen Berufsunfälle und Unfälle auf dem Arbeitsweg versichert; die Prämie trägt ' +
          'die Arbeitgeberin. Weil das Pensum unter acht Stunden pro Woche liegt, sind Nichtberufsunfälle nicht ' +
          'über die Arbeitgeberin versichert. Die Arbeitnehmerin sorgt dafür selbst, etwa über ihre Krankenkasse.',
    'Mit der Quellensteuer ist die Einkommenssteuer auf diesem Lohn abgegolten. Nach Ablauf des Jahres stellt ' +
      'die Ausgleichskasse der Arbeitnehmerin eine Bestätigung über den Abzug aus.',
  )

  if (person.ausweis !== 'CH') {
    const gueltig = person.ausweisGueltigBis ? `, gültig bis ${formatDate(person.ausweisGueltigBis)}` : ''
    const pflicht = ausweisPflicht(person.ausweis)
    abschnitt(
      'Aufenthalt und Arbeitsbewilligung',
      `Die Arbeitnehmerin bestätigt, dass sie über eine gültige Aufenthalts- und Arbeitsberechtigung verfügt ` +
        `(${AUSWEIS_LABELS[person.ausweis]}${gueltig}), und legt den Ausweis vor Arbeitsbeginn vor. ` +
        'Änderungen ihres Aufenthaltsstatus und die Verlängerung des Ausweises teilt sie der Arbeitgeberin unverzüglich mit.',
      ...(pflicht === 'meldung'
        ? ['Die Arbeitgeberin meldet die Erwerbstätigkeit vor dem Stellenantritt der zuständigen Behörde.']
        : pflicht === 'bewilligung'
          ? ['Das Arbeitsverhältnis beginnt erst, wenn die Bewilligung der zuständigen Behörde vorliegt.']
          : []),
    )
  }

  abschnitt(
    'Verschwiegenheit und Schlüssel',
    'Die Arbeitnehmerin behandelt alles, was sie im Haushalt der Arbeitgeberin erfährt, vertraulich – auch nach ' +
      'dem Ende des Arbeitsverhältnisses. Ausgehändigte Schlüssel bewahrt sie sorgfältig auf und gibt sie ' +
      'spätestens am letzten Arbeitstag zurück. Schäden meldet sie sofort.',
  )

  abschnitt(
    'Kündigung',
    'Nach Ablauf der Probezeit kann das Arbeitsverhältnis schriftlich auf das Ende eines Monats gekündigt werden, ' +
      'mit einer Frist von einem Monat im ersten Dienstjahr, zwei Monaten im zweiten und dritten und drei ' +
      'Monaten ab dem vierten Dienstjahr (Art. 10 NAV Hausdienst).',
  )

  abschnitt(
    'Schlussbestimmungen',
    'Die Arbeitnehmerin darf auch für andere Arbeitgeberinnen und Arbeitgeber tätig sein; Art. 7 Abs. 2 NAV ' +
      'Hausdienst gilt nicht. Im Übrigen gelten der Normalarbeitsvertrag für den Hausdienst des Kantons Bern ' +
      '(BSG 222.153.22), soweit anwendbar der Normalarbeitsvertrag Hauswirtschaft des Bundes, und das ' +
      'Obligationenrecht. Ein Exemplar des NAV Hausdienst hat die Arbeitnehmerin mit diesem Vertrag erhalten.',
    'Änderungen und Ergänzungen dieses Vertrags bedürfen der Schriftform. Der Vertrag wird zweifach ausgefertigt; ' +
      'jede Partei erhält ein unterzeichnetes Exemplar.',
  )

  bloecke.push({
    typ: 'unterschriften',
    ortDatum: `${ortOhnePlz(ag.plzOrt) || 'Ort'}, den`,
    felder: [`Arbeitgeberin: ${ag.name}`, `Arbeitnehmerin: ${name}`],
  })

  return {
    titel: arbeitsvertragTitel(person),
    fuss: `Arbeitsvertrag ${ag.name} – ${name}`,
    bloecke,
  }
}
