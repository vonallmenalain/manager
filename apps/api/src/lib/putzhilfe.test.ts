import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  angestellteInputSchema,
  arbeitsvertragDokument,
  berechneMonat,
  ferienMillipercent,
  formatAhvNummer,
  formatIban,
  jahresabrechnungDokument,
  lohnabrechnungDokument,
  naechstesJahr,
  parseSatz,
  parseStunden,
  personKopf,
  pruefeAhvNummer,
  pruefeIban,
  putzhilfeHinweise,
  putzhilfeJahre,
  rundeAuf5Rappen,
  saetzeFuerJahr,
  stundenlohnAufschluesseln,
  werteJahrAus,
  type Abschluss,
  type Angestellte,
  type Arbeitgeber,
  type DokBlock,
  type Dokument,
  type Einsatz,
  type PutzhilfeDaten,
} from '@manager/shared'

/**
 * Eine erfundene Putzhilfe – Musterwerte, wie sie die Behörden selbst
 * veröffentlichen (AHV-Nummer der ZAS, IBAN aus der Norm).
 */
function person(overrides: Record<string, unknown> = {}): Angestellte {
  const input = angestellteInputSchema.parse({
    vorname: 'Erika',
    nachname: 'Muster',
    strasse: 'Musterweg 1',
    plzOrt: '3000 Bern',
    geburtsdatum: '1990-05-01',
    ahvNummer: '7569217076985',
    iban: 'CH9300762011623852957',
    eintritt: '2027-01-04',
    lohnsaetze: [{ gueltigAb: '2027-01-01', betragCents: 3000 }],
    ...overrides,
  })
  return {
    ...input,
    id: 'p1',
    vertragDocumentId: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  }
}

const ARBEITGEBER: Arbeitgeber = {
  name: 'Beispiel Arbeitgeberin',
  strasse: 'Beispielstrasse 2',
  plzOrt: '3000 Bern',
  telefon: '',
  email: '',
  abrechnungsnummer: '123.456',
}

let zaehler = 0
function einsatz(datum: string, stunden: number, overrides: Partial<Einsatz> = {}): Einsatz {
  zaehler += 1
  return {
    id: `e${zaehler}`,
    angestellteId: 'p1',
    datum,
    minuten: stunden * 60,
    art: 'arbeit',
    spesenCents: 0,
    notiz: '',
    createdAt: `2027-01-01T00:00:${String(zaehler % 60).padStart(2, '0')}.000Z`,
    ...overrides,
  }
}

/** 16 Stunden im Januar 2027, viermal vier. */
const JANUAR = [
  einsatz('2027-01-05', 4),
  einsatz('2027-01-12', 4),
  einsatz('2027-01-19', 4),
  einsatz('2027-01-26', 4),
]

function texte(dokument: Dokument): string {
  const teile: string[] = [dokument.titel]
  const sammle = (block: DokBlock) => {
    switch (block.typ) {
      case 'kopf':
        teile.push(...block.links, ...block.rechts)
        break
      case 'titel':
        teile.push(block.text, block.unter ?? '')
        break
      case 'ueberschrift':
      case 'absatz':
        teile.push(block.text)
        break
      case 'tabelle':
        teile.push(...block.spalten.map((s) => s.text))
        for (const zeile of block.zeilen) teile.push(zeile.zellen.join(' | '))
        break
      case 'unterschriften':
        teile.push(block.ortDatum, ...block.felder)
        break
    }
  }
  dokument.bloecke.forEach(sammle)
  return teile.join('\n')
}

describe('Rundung und Sätze', () => {
  it('rundet auf 5 Rappen, die Hälfte nach oben', () => {
    assert.equal(rundeAuf5Rappen(2756), 2755)
    assert.equal(rundeAuf5Rappen(2757.5), 2760)
    assert.equal(rundeAuf5Rappen(262.6), 265)
    assert.equal(rundeAuf5Rappen(275.5), 275)
    assert.equal(rundeAuf5Rappen(0), 0)
  })

  it('rechnet den Ferienzuschlag aus den Wochen', () => {
    assert.equal(ferienMillipercent(4), 8330)
    assert.equal(ferienMillipercent(5), 10640)
    assert.equal(ferienMillipercent(6), 13040)
  })

  it('liest Sätze in jeder Schreibweise', () => {
    assert.equal(parseSatz('5.3'), 5300)
    assert.equal(parseSatz('5,30 %'), 5300)
    assert.equal(parseSatz('0.505'), 505)
    assert.equal(parseSatz(''), null)
    assert.equal(parseSatz('abc'), null)
  })

  it('nimmt die Sätze des Merkblatts und übernimmt sie für spätere Jahre', () => {
    const j2027 = saetzeFuerJahr(2027, [])
    assert.equal(j2027.quelle, 'merkblatt')
    assert.equal(j2027.saetze.ahvAn, 5300)
    assert.equal(j2027.saetze.fakAg, 1450)

    const j2028 = saetzeFuerJahr(2028, [])
    assert.equal(j2028.quelle, 'uebernommen')
    assert.equal(j2028.ausJahr, 2027)
    assert.equal(j2028.saetze.year, 2028)

    const eigene = { ...j2027.saetze, year: 2028, ahvAn: 5400 }
    const erfasst = saetzeFuerJahr(2028, [eigene])
    assert.equal(erfasst.quelle, 'erfasst')
    assert.equal(erfasst.saetze.ahvAn, 5400)
    assert.equal(saetzeFuerJahr(2029, [eigene]).ausJahr, 2028)
  })
})

describe('AHV-Nummer und IBAN', () => {
  it('prüft die Prüfziffer der AHV-Nummer', () => {
    assert.ok(pruefeAhvNummer('756.9217.0769.85'))
    assert.ok(pruefeAhvNummer('7569217076985'))
    assert.ok(!pruefeAhvNummer('756.9217.0769.84'))
    assert.ok(!pruefeAhvNummer('123.4567.8901.23'))
    assert.ok(!pruefeAhvNummer('756.9217'))
    assert.equal(formatAhvNummer('7569217076985'), '756.9217.0769.85')
  })

  it('prüft die IBAN nach Modulo 97', () => {
    assert.ok(pruefeIban('CH93 0076 2011 6238 5295 7'))
    assert.ok(pruefeIban('ch9300762011623852957'))
    assert.ok(!pruefeIban('CH93 0076 2011 6238 5295 8'))
    assert.ok(!pruefeIban('CH93 0076 2011 6238 5295'))
    assert.equal(formatIban('CH9300762011623852957'), 'CH93 0076 2011 6238 5295 7')
  })

  it('weist eine falsche AHV-Nummer beim Erfassen zurück', () => {
    const result = angestellteInputSchema.safeParse({
      vorname: 'Erika',
      nachname: 'Muster',
      ahvNummer: '756.9217.0769.84',
      eintritt: '2027-01-04',
      lohnsaetze: [{ gueltigAb: '2027-01-01', betragCents: 3000 }],
    })
    assert.ok(!result.success)
    assert.deepEqual(result.error.issues[0]?.path, ['ahvNummer'])
  })
})

describe('parseStunden', () => {
  it('liest Stunden in jeder üblichen Schreibweise', () => {
    assert.equal(parseStunden('1.5'), 90)
    assert.equal(parseStunden('1,5'), 90)
    assert.equal(parseStunden('1:30'), 90)
    assert.equal(parseStunden('1 h 30'), 90)
    assert.equal(parseStunden('90 min'), 90)
    assert.equal(parseStunden('2'), 120)
    assert.equal(parseStunden('2 h'), 120)
    assert.equal(parseStunden('1.25'), 75)
  })

  it('lehnt ab, was keine Dauer ist', () => {
    assert.equal(parseStunden(''), null)
    assert.equal(parseStunden('abc'), null)
    assert.equal(parseStunden('0'), null)
    assert.equal(parseStunden('13'), null)
  })
})

describe('berechneMonat', () => {
  const saetze = saetzeFuerJahr(2027, [])

  it('rechnet einen Monat mit 16 Stunden à CHF 30 plus Ferien', () => {
    const a = berechneMonat({ person: person(), einsaetze: JANUAR, year: 2027, month: 1, saetze })
    assert.ok(a)
    assert.equal(a.minuten, 16 * 60)
    assert.equal(a.lohnZeilen.length, 1)
    assert.equal(a.grundlohnCents, 48000)
    assert.equal(a.ferienCents, 4000)
    assert.equal(a.bruttoCents, 52000)

    const abzug = Object.fromEntries(a.abzuege.map((p) => [p.key, p.cents]))
    assert.deepEqual(abzug, { ahv: 2755, alv: 570, qst: 2600 })
    assert.equal(a.abzuegeCents, 5925)
    assert.equal(a.nettoCents, 46075)
    assert.equal(a.auszahlungCents, 46075)

    const beitrag = Object.fromEntries(a.arbeitgeber.map((p) => [p.key, p.cents]))
    assert.deepEqual(beitrag, { ahv: 2755, alv: 570, fak: 755, vk: 275, bu: 265 })
    assert.equal(a.arbeitgeberCents, 4620)
    assert.equal(a.rueckstellungCents, 10545)
  })

  it('rechnet die Ferien immer dazu, auch bei einem älteren Satz „inkl. Ferien"', () => {
    // So stand ein Satz gespeichert, als es die Wahl noch gab.
    const alt = JSON.parse('{"gueltigAb":"2027-01-01","betragCents":3000,"inklFerien":true}')
    const p = person({ lohnsaetze: [alt] })
    assert.deepEqual(p.lohnsaetze, [{ gueltigAb: '2027-01-01', betragCents: 3000 }])
    const a = berechneMonat({ person: p, einsaetze: JANUAR, year: 2027, month: 1, saetze })
    assert.ok(a)
    assert.equal(a.grundlohnCents, 48000)
    assert.equal(a.ferienCents, 4000)
    assert.equal(a.bruttoCents, 52000)
  })

  it('zieht den Nichtberufsunfall nur ab acht Stunden pro Woche ab', () => {
    const a = berechneMonat({
      person: person({ nbuPflichtig: true }),
      einsaetze: JANUAR,
      year: 2027,
      month: 1,
      saetze,
    })
    assert.ok(a)
    assert.equal(a.abzuege.find((p) => p.key === 'nbu')?.cents, 745)
  })

  it('schreibt eine Lohnerhöhung mitten im Monat auf eine eigene Zeile', () => {
    const p = person({
      lohnsaetze: [
        { gueltigAb: '2027-01-01', betragCents: 3000 },
        { gueltigAb: '2027-01-15', betragCents: 3200 },
      ],
    })
    const a = berechneMonat({ person: p, einsaetze: JANUAR, year: 2027, month: 1, saetze })
    assert.ok(a)
    assert.equal(a.lohnZeilen.length, 2)
    assert.deepEqual(
      a.lohnZeilen.map((z) => [z.minuten, z.satzCents, z.cents]),
      [
        [480, 3000, 24000],
        [480, 3200, 25600],
      ],
    )
  })

  it('zahlt Spesen ohne Abzüge aus und lässt fremde Monate weg', () => {
    const einsaetze = [...JANUAR, einsatz('2027-01-28', 1, { spesenCents: 1290 }), einsatz('2027-02-02', 3)]
    const a = berechneMonat({ person: person(), einsaetze, year: 2027, month: 1, saetze })
    assert.ok(a)
    assert.equal(a.minuten, 17 * 60)
    assert.equal(a.spesenCents, 1290)
    assert.equal(a.auszahlungCents, a.nettoCents + 1290)
    assert.equal(berechneMonat({ person: person(), einsaetze, year: 2027, month: 3, saetze }), null)
  })

  it('schlüsselt den Stundenlohn für den Vertrag auf', () => {
    const lohn = stundenlohnAufschluesseln(
      { gueltigAb: '2027-01-01', betragCents: 3000 },
      4,
      saetze.saetze,
      false,
    )
    assert.equal(lohn.grundlohnCents, 3000)
    assert.equal(lohn.ferienCents, 250)
    assert.equal(lohn.bruttoCents, 3250)
    assert.equal(lohn.abzuege.length, 3)
  })
})

describe('werteJahrAus', () => {
  const januar = berechneMonat({
    person: person(),
    einsaetze: JANUAR,
    year: 2027,
    month: 1,
    saetze: saetzeFuerJahr(2027, []),
  })
  assert.ok(januar)
  const abschluss: Abschluss = {
    id: 'a1',
    angestellteId: 'p1',
    year: 2027,
    month: 1,
    abrechnung: januar,
    arbeitgeber: ARBEITGEBER,
    person: personKopf(person()),
    abgeschlossenAm: '2027-01-29T10:00:00.000Z',
    bezahltAm: '2027-01-30',
    documentId: null,
  }

  it('nimmt abgeschlossene Monate, wie sie festgehalten sind', () => {
    const einsaetze = [...JANUAR, einsatz('2027-02-02', 4)]
    const jahr = werteJahrAus({ year: 2027, person: person(), einsaetze, abschluesse: [abschluss], saetze: [] })
    assert.equal(jahr.monate[0]?.status, 'bezahlt')
    assert.equal(jahr.monate[0]?.abweichend, false)
    assert.equal(jahr.monate[1]?.status, 'offen')
    assert.equal(jahr.monate[2]?.status, 'leer')
    assert.deepEqual(jahr.offeneMonate, [2])
    assert.equal(jahr.summe.minuten, 20 * 60)
    assert.equal(jahr.summe.bruttoCents, 52000 + 13000)
    assert.equal(jahr.von, '2027-01-04')
    assert.equal(jahr.bis, '2027-12-31')
    assert.equal(jahr.ueberVavGrenze, false)
  })

  it('merkt, wenn sich ein abgeschlossener Monat seither geändert hätte', () => {
    const einsaetze = [...JANUAR, einsatz('2027-01-29', 2)]
    const jahr = werteJahrAus({ year: 2027, person: person(), einsaetze, abschluesse: [abschluss], saetze: [] })
    assert.equal(jahr.monate[0]?.abweichend, true)
    assert.equal(jahr.summe.minuten, 16 * 60)
  })

  it('kommt mit der Rückstellung auf die Rechnung der AKB – bis auf Rundungsrappen', () => {
    const einsaetze = Array.from({ length: 12 }, (_, i) =>
      [5, 12, 19, 26].map((tag) => einsatz(`2027-${String(i + 1).padStart(2, '0')}-${tag}`, 1.5)),
    ).flat()
    const jahr = werteJahrAus({ year: 2027, person: person(), einsaetze, abschluesse: [], saetze: [] })
    assert.equal(jahr.summe.minuten, 12 * 4 * 90)
    // Jeder der sieben Posten eines Monats ist auf 5 Rappen gerundet, also um
    // höchstens 2.5 Rappen daneben – übers Jahr ein paar Franken höchstens.
    assert.ok(jahr.differenzCents !== 0)
    assert.ok(Math.abs(jahr.differenzCents) <= 12 * 7 * 2.5, `Differenz ${jahr.differenzCents}`)
    const keys = jahr.akb.posten.map((p) => p.key)
    assert.deepEqual(keys, ['ahv', 'alv', 'fak', 'vk', 'bu', 'qst'])
  })

  it('meldet einen Jahreslohn über der Grenze des vereinfachten Verfahrens', () => {
    const einsaetze = Array.from({ length: 200 }, (_, i) => {
      const tag = new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10)
      return einsatz(tag, 4)
    })
    const jahr = werteJahrAus({ year: 2027, person: person(), einsaetze, abschluesse: [], saetze: [] })
    assert.equal(jahr.ueberVavGrenze, true)
  })
})

describe('putzhilfeHinweise', () => {
  function daten(overrides: Partial<PutzhilfeDaten> = {}): PutzhilfeDaten {
    return {
      arbeitgeber: ARBEITGEBER,
      angestellte: [person()],
      einsaetze: [],
      abschluesse: [],
      saetze: [],
      jahre: [],
      ...overrides,
    }
  }

  it('fragt zuerst nach Arbeitgeberin und Putzhilfe', () => {
    const keys = putzhilfeHinweise(daten({ arbeitgeber: null, angestellte: [] }), '2026-12-14').map((h) => h.key)
    assert.deepEqual(keys, ['arbeitgeber', 'person'])
  })

  it('erinnert bei Status S an die Meldung vor dem ersten Arbeitstag', () => {
    const hinweise = putzhilfeHinweise(daten({ angestellte: [person({ ausweis: 'S' })] }), '2026-12-14')
    const meldung = hinweise.find((h) => h.key === 'bewilligung-p1')
    assert.ok(meldung)
    assert.equal(meldung.ton, 'wichtig')
    assert.match(meldung.text, /EasyGov/)

    const gemeldet = putzhilfeHinweise(
      daten({ angestellte: [person({ ausweis: 'S', bewilligungGemeldetAm: '2026-12-20' })] }),
      '2026-12-21',
    )
    assert.ok(!gemeldet.some((h) => h.key === 'bewilligung-p1'))
  })

  it('mahnt offene und unbezahlte Monate und die Lohnmeldung', () => {
    const hinweise = putzhilfeHinweise(daten({ einsaetze: JANUAR }), '2028-01-10')
    const keys = hinweise.map((h) => h.key)
    assert.ok(keys.includes('abschliessen-p1-2027-1'))
    assert.ok(keys.includes('meldung-2027'))
    assert.ok(keys.includes('vertrag-p1'))
    // Wichtiges zuerst.
    const erstesInfo = hinweise.findIndex((h) => h.ton === 'info')
    assert.ok(hinweise.slice(erstesInfo).every((h) => h.ton === 'info'))

    const gemeldet = putzhilfeHinweise(
      daten({
        einsaetze: JANUAR,
        jahre: [
          { year: 2027, gemeldetAm: '2028-01-08', rechnungCents: 12000, rechnungBezahltAm: null, documentId: null },
        ],
      }),
      '2028-02-10',
    ).map((h) => h.key)
    assert.ok(!gemeldet.includes('meldung-2027'))
    assert.ok(gemeldet.includes('rechnung-2027'))
  })

  it('erinnert im laufenden Monat erst in den letzten Tagen', () => {
    const einsaetze = [einsatz('2027-03-02', 2)]
    const frueh = putzhilfeHinweise(daten({ einsaetze }), '2027-03-10').map((h) => h.key)
    const spaet = putzhilfeHinweise(daten({ einsaetze }), '2027-03-28').map((h) => h.key)
    assert.ok(!frueh.includes('abschliessen-p1-2027-3'))
    assert.ok(spaet.includes('abschliessen-p1-2027-3'))
  })
})

describe('putzhilfeJahre', () => {
  const leer: PutzhilfeDaten = {
    arbeitgeber: ARBEITGEBER,
    angestellte: [person()],
    einsaetze: [],
    abschluesse: [],
    saetze: [],
    jahre: [],
  }

  it('zeigt vor dem Eintritt nur das erste Arbeitsjahr, nicht das laufende', () => {
    assert.deepEqual(putzhilfeJahre(leer, 'p1', '2026-12-14'), [2027])
    assert.equal(naechstesJahr(putzhilfeJahre(leer, 'p1', '2026-12-14'), 2026), 2027)
  })

  it('führt das laufende Jahr, solange die Putzhilfe angestellt ist', () => {
    assert.deepEqual(putzhilfeJahre(leer, 'p1', '2029-03-01'), [2027, 2029])
    const ausgetreten = { ...leer, angestellte: [person({ austritt: '2028-06-30' })] }
    assert.deepEqual(putzhilfeJahre(ausgetreten, 'p1', '2030-01-10'), [2027])
  })

  it('zeigt ein Jahr mit Einsätzen auch vor dem Eintritt', () => {
    const daten = { ...leer, einsaetze: [einsatz('2026-12-18', 2)] }
    assert.deepEqual(putzhilfeJahre(daten, 'p1', '2026-12-20'), [2026, 2027])
  })

  it('wählt das nächstliegende Jahr, bei Gleichstand das spätere', () => {
    assert.equal(naechstesJahr([2027, 2029], 2029), 2029)
    assert.equal(naechstesJahr([2027, 2029], 2028), 2029)
    assert.equal(naechstesJahr([2027, 2029], 2031), 2029)
    assert.equal(naechstesJahr([], 2026), 2026)
  })
})

describe('Dokumente', () => {
  const saetze = saetzeFuerJahr(2027, [])

  it('zeigt auf der Lohnabrechnung Lohn, Abzüge und Auszahlung', () => {
    const abrechnung = berechneMonat({ person: person(), einsaetze: JANUAR, year: 2027, month: 1, saetze })
    assert.ok(abrechnung)
    const dokument = lohnabrechnungDokument({
      abrechnung,
      arbeitgeber: ARBEITGEBER,
      person: personKopf(person()),
      datum: '2027-01-29',
    })
    const text = texte(dokument)
    assert.match(dokument.titel, /Lohnabrechnung Januar 2027 – Erika Muster/)
    assert.match(text, /Bruttolohn \| {2}\| 520\.00/)
    assert.match(text, /Ferienentschädigung \| 8\.33 % \| 40\.00/)
    assert.match(text, /AHV\/IV\/EO \| 5\.30 % \| – 27\.55/)
    assert.match(text, /Auszahlung \(Nettolohn\) \| {2}\| 460\.75/)
    assert.match(text, /756\.9217\.0769\.85/)
    assert.match(text, /VAVplus/)
  })

  it('fasst das Jahr für Lohnausweis und Lohnmeldung zusammen', () => {
    const auswertung = werteJahrAus({ year: 2027, person: person(), einsaetze: JANUAR, abschluesse: [], saetze: [] })
    const text = texte(
      jahresabrechnungDokument({
        auswertung,
        arbeitgeber: ARBEITGEBER,
        person: personKopf(person()),
        datum: '2028-01-05',
      }),
    )
    assert.match(text, /Noch nicht abgeschlossen: Januar/)
    assert.match(text, /8 \| Bruttolohn total \| 520\.00/)
    assert.match(text, /AHV-pflichtiger Bruttolohn \| CHF 520\.00/)
    assert.match(text, /bis 30\. Januar 2028/)
  })

  it('schreibt den Arbeitsvertrag nach dem NAV Hausdienst, ohne Krankentaggeldversicherung', () => {
    const text = texte(
      arbeitsvertragDokument({ arbeitgeber: ARBEITGEBER, person: person(), saetze, datum: '2026-12-14' }),
    )
    assert.match(text, /Das Arbeitsverhältnis beginnt am 04\.01\.2027/)
    assert.match(
      text,
      /Stundenlohn von CHF 32\.50 brutto \(Grundlohn CHF 30\.00 plus CHF 2\.50 Ferienentschädigung\)\. Daraus ergibt sich:/,
    )
    assert.doesNotMatch(text, /zuzüglich Ferienentschädigung/)
    assert.match(text, /Bruttolohn pro Stunde \| 32\.50/)
    assert.match(text, /Art\. 35 Abs\. 3 Bst\. b und Art\. 36 NAV Hausdienst wird ausdrücklich wegbedungen/)
    assert.match(text, /Auf Wunsch der Arbeitnehmerin und im gegenseitigen Einverständnis verzichten die Parteien/)
    assert.match(text, /– nachfolgend Arbeitgeberin genannt –/)
    assert.match(text, /– nachfolgend Arbeitnehmerin genannt –/)
    assert.match(text, /Als Richtwert ist ein Pensum von 1 bis 2 Stunden pro Woche vorgesehen\. Ein Anspruch/)
    assert.doesNotMatch(text, /nach Bedarf der Arbeitgeberin|frei, ihn anzunehmen/)
    assert.doesNotMatch(text, /Vortag absagen|abgesagten Einsatz|Art\. 324 OR|so früh wie möglich/)
    assert.match(text, /Die Arbeitgeberin hält die geleisteten Stunden fest/)
    assert.doesNotMatch(text, /einsehen/)
    assert.match(text, /Art\. 10 NAV Hausdienst/)
    assert.match(text, /Nichtberufsunfälle nicht über die Arbeitgeberin versichert/)
    assert.match(text, /Bern, den/)
    assert.doesNotMatch(text, /Arbeitsbewilligung/)
  })

  it('übernimmt Pensum und übliche Einsatzzeit wörtlich als einen Absatz', () => {
    const vertrag = arbeitsvertragDokument({
      arbeitgeber: ARBEITGEBER,
      person: person({
        pensum: 'Geplant sind etwa 2 Stunden alle 2 Wochen, ohne Anspruch auf eine bestimmte Anzahl Stunden.',
        einsatzzeiten: '  Meist am Dienstagmorgen  ',
      }),
      saetze,
      datum: '2026-12-14',
    })
    const absaetze = vertrag.bloecke.flatMap((block) => (block.typ === 'absatz' ? [block.text] : []))
    assert.ok(
      absaetze.includes(
        'Geplant sind etwa 2 Stunden alle 2 Wochen, ohne Anspruch auf eine bestimmte Anzahl Stunden. ' +
          'Meist am Dienstagmorgen.',
      ),
    )
    assert.doesNotMatch(texte(vertrag), /Als Richtwert ist ein Pensum von/)
  })

  it('lässt den Absatz weg, wenn Pensum und Einsatzzeit leer sind', () => {
    const vertrag = arbeitsvertragDokument({
      arbeitgeber: ARBEITGEBER,
      person: person({ pensum: '', einsatzzeiten: '' }),
      saetze,
      datum: '2026-12-14',
    })
    const absaetze = vertrag.bloecke.flatMap((block) => (block.typ === 'absatz' ? [block.text] : []))
    assert.ok(absaetze.every((text) => text.trim()))
    assert.match(texte(vertrag), /3\. Arbeitszeit/)
    assert.match(texte(vertrag), /Die Arbeitgeberin hält die geleisteten Stunden fest/)
  })

  it('verlangt bei Status S die Meldung vor dem Stellenantritt', () => {
    const text = texte(
      arbeitsvertragDokument({
        arbeitgeber: ARBEITGEBER,
        person: person({ ausweis: 'S', ausweisGueltigBis: '2028-03-04' }),
        saetze,
        datum: '2026-12-14',
      }),
    )
    assert.match(text, /Aufenthalt und Arbeitsbewilligung/)
    assert.match(text, /gültig bis 04\.03\.2028/)
    assert.match(text, /meldet die Erwerbstätigkeit vor dem Stellenantritt/)
  })
})
