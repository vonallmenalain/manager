import {
  EINSATZ_ARTEN,
  EINSATZ_ART_LABELS,
  formatStunden,
  monthName,
  putzhilfeHinweise,
  putzhilfeJahre,
  vollerName,
  werteJahrAus,
  type Angestellte,
  type Einsatz,
  type EinsatzInput,
  type PutzhilfeAblage,
  type PutzhilfeDaten,
} from '@manager/shared'

import {
  chf,
  datum,
  franken,
  inFranken,
  jahr,
  kennung,
  lesend,
  monat,
  ohneUndefiniertes,
  rappen,
  schreibend,
  tag,
  verlangeAenderung,
  WerkzeugFehler,
  z,
  zeilen,
  type Getan,
  type Ruf,
  type Schritt,
  type Werkzeug,
} from './typen.js'

const PFAD = '/api/putzhilfe'

const lade = (ruf: Ruf) => ruf<PutzhilfeDaten>('GET', PFAD)

function findePerson(daten: PutzhilfeDaten, id: string | undefined): Angestellte {
  if (!id) {
    const [einzige, ...weitere] = daten.angestellte
    if (einzige && weitere.length === 0) return einzige
    throw new WerkzeugFehler(
      einzige
        ? `Welche Person? ${daten.angestellte.map((p) => `${vollerName(p)} (${p.id})`).join(', ')}`
        : 'Es ist noch keine Putzhilfe erfasst. Das geht nur in der App im Bereich Putzhilfe.',
    )
  }
  const person = daten.angestellte.find((kandidat) => kandidat.id === id)
  if (!person) throw new WerkzeugFehler('Diese Person gibt es nicht.')
  return person
}

function findeAbschluss(daten: PutzhilfeDaten, personId: string, year: number, month: number) {
  const abschluss = daten.abschluesse.find(
    (kandidat) =>
      kandidat.angestellteId === personId && kandidat.year === year && kandidat.month === month,
  )
  if (!abschluss) {
    throw new WerkzeugFehler(`${monthName(month)} ${year} ist nicht abgeschlossen.`)
  }
  return abschluss
}

const auswerten = (daten: PutzhilfeDaten, person: Angestellte, year: number) =>
  werteJahrAus({
    year,
    person,
    einsaetze: daten.einsaetze,
    abschluesse: daten.abschluesse,
    saetze: daten.saetze,
  })

const einsatzFelder = (einsatz: Einsatz): EinsatzInput => ({
  angestellteId: einsatz.angestellteId,
  datum: einsatz.datum,
  minuten: einsatz.minuten,
  art: einsatz.art,
  spesenCents: einsatz.spesenCents,
  notiz: einsatz.notiz,
})

function beschreibeEinsatz(einsatz: EinsatzInput, person: Angestellte) {
  return zeilen(
    ['Person', vollerName(person)],
    ['Datum', tag(einsatz.datum)],
    ['Dauer', `${formatStunden(einsatz.minuten)} h`],
    ['Art', einsatz.art !== 'arbeit' && EINSATZ_ART_LABELS[einsatz.art]],
    ['Spesen', einsatz.spesenCents > 0 && franken(einsatz.spesenCents)],
    ['Notiz', einsatz.notiz],
  )
}

const personFeld = kennung
  .optional()
  .describe('id der Putzhilfe. Weglassen, wenn nur eine erfasst ist.')

export const PUTZHILFE_WERKZEUGE: Werkzeug[] = [
  lesend({
    name: 'putzhilfe_lesen',
    ort: 'Putzhilfe',
    beschreibung:
      'Ein Jahr der Putzhilfe: Einsätze mit id, je Monat Stunden, Löhne, Abzüge und Stand (offen, abgeschlossen, bezahlt), Jahressummen, AKB-Rechnung und was zu tun ist.',
    eingabe: z.object({ jahr: jahr.optional().describe('Ohne Angabe das laufende Jahr.') }),
    async lies(eingabe, u) {
      const daten = await lade(u.ruf)
      const year = eingabe.jahr ?? Number(u.heute.slice(0, 4))
      return inFranken({
        jahr: year,
        // Adresse, AHV-Nummer, IBAN und Ausweis bleiben hier. Für keine Frage,
        // die der Assistent beantwortet, müssten sie das Haus verlassen.
        personen: daten.angestellte.map((person) => {
          const { monate, summe, akb } = auswerten(daten, person, year)
          return {
            id: person.id,
            name: vollerName(person),
            eintritt: person.eintritt,
            austritt: person.austritt,
            ferienWochen: person.ferienWochen,
            stundenloehne: person.lohnsaetze,
            jahreMitDaten: putzhilfeJahre(daten, person.id, u.heute),
            einsaetze: daten.einsaetze
              .filter(
                (einsatz) =>
                  einsatz.angestellteId === person.id && einsatz.datum.startsWith(`${year}-`),
              )
              .map(({ id, datum: am, minuten, art, spesenCents, notiz }) => ({
                id,
                datum: am,
                stunden: minuten / 60,
                art,
                spesenCents,
                ...(notiz ? { notiz } : {}),
              })),
            monate: monate.flatMap(({ month, status, abrechnung, abschluss }) =>
              abrechnung
                ? [
                    {
                      monat: month,
                      status,
                      stunden: abrechnung.minuten / 60,
                      bruttoCents: abrechnung.bruttoCents,
                      abzuegeCents: abrechnung.abzuegeCents,
                      auszahlungCents: abrechnung.auszahlungCents,
                      bezahltAm: abschluss?.bezahltAm ?? null,
                      dokumentId: abschluss?.documentId ?? null,
                    },
                  ]
                : [],
            ),
            jahressumme: {
              stunden: summe.minuten / 60,
              bruttoCents: summe.bruttoCents,
              abzuegeCents: summe.abzuegeCents,
              auszahlungCents: summe.auszahlungCents,
              rueckstellungFuerAkbCents: summe.rueckstellungCents,
              erwarteteAkbRechnungCents: akb.totalCents,
            },
          }
        }),
        ausgleichskasse: daten.jahre.find((eintrag) => eintrag.year === year) ?? null,
        zuTun: putzhilfeHinweise(daten, u.heute).map((hinweis) => hinweis.text),
      })
    },
  }),

  schreibend({
    name: 'einsatz_speichern',
    betrifft: ['putzhilfe'],
    beschreibung:
      'Erfasst einen Einsatz der Putzhilfe (ohne id, dann sind datum und stunden nötig) oder ändert einen (mit id, nur Angegebenes).',
    eingabe: z.object({
      id: kennung.optional(),
      person_id: personFeld,
      datum: datum.optional(),
      stunden: z.number().min(0.02).max(12).optional().describe('Dezimal: 1.5 heisst 1 h 30.'),
      art: z
        .enum(EINSATZ_ARTEN)
        .optional()
        .describe('ausfall: kurzfristig abgesagt, wird bezahlt. krank: Lohnfortzahlung.'),
      spesen_chf: chf.optional(),
      notiz: z.string().trim().max(200).optional(),
    }),
    async bereite(eingabe, u) {
      const daten = await lade(u.ruf)
      const vorher = daten.einsaetze.find((einsatz) => einsatz.id === eingabe.id)
      if (eingabe.id && !vorher) throw new WerkzeugFehler('Diesen Einsatz gibt es nicht.')
      const person = findePerson(daten, eingabe.person_id ?? vorher?.angestellteId)
      const { stunden, spesen_chf: spesen } = eingabe
      const neu = ohneUndefiniertes({
        angestellteId: eingabe.person_id,
        datum: eingabe.datum,
        minuten: stunden === undefined ? undefined : Math.round(stunden * 60),
        art: eingabe.art,
        spesenCents: spesen === undefined ? undefined : rappen(spesen),
        notiz: eingabe.notiz,
      })
      verlangeAenderung(neu)
      const danach = {
        ...(vorher
          ? einsatzFelder(vorher)
          : { angestellteId: person.id, art: 'arbeit', spesenCents: 0, notiz: '' }),
        ...neu,
      } as EinsatzInput
      if (!danach.datum || !danach.minuten) {
        throw new WerkzeugFehler('Es braucht das Datum und die Stunden.')
      }

      const pfad = `${PFAD}/einsaetze`
      return {
        titel: vorher ? `Einsatz vom ${tag(vorher.datum)} ändern` : 'Einsatz erfassen',
        zeilen: beschreibeEinsatz(danach, person),
        async tue(): Promise<Getan> {
          if (vorher) {
            await u.ruf('PUT', `${pfad}/${vorher.id}`, danach)
            return {
              ergebnis: { id: vorher.id },
              pfad: '/putzhilfe',
              rueckgaengig: {
                schritte: [
                  { methode: 'PUT', pfad: `${pfad}/${vorher.id}`, koerper: einsatzFelder(vorher) },
                ],
                unveraendert: { pfad: PFAD, feld: 'einsaetze', wo: { id: vorher.id } },
              },
            }
          }
          const bekannt = new Set(daten.einsaetze.map((einsatz) => einsatz.id))
          const nachher = await u.ruf<PutzhilfeDaten>('POST', pfad, danach)
          const id = nachher.einsaetze.find((einsatz) => !bekannt.has(einsatz.id))?.id
          return {
            ergebnis: { id },
            pfad: '/putzhilfe',
            ...(id
              ? { rueckgaengig: { schritte: [{ methode: 'DELETE', pfad: `${pfad}/${id}` }] } }
              : {}),
          }
        },
      }
    },
  }),

  schreibend({
    name: 'einsatz_loeschen',
    betrifft: ['putzhilfe'],
    beschreibung: 'Löscht einen Einsatz der Putzhilfe.',
    eingabe: z.object({ id: kennung }),
    async bereite({ id }, u) {
      const daten = await lade(u.ruf)
      const einsatz = daten.einsaetze.find((kandidat) => kandidat.id === id)
      if (!einsatz) throw new WerkzeugFehler('Diesen Einsatz gibt es nicht.')
      return {
        titel: 'Einsatz löschen',
        zeilen: beschreibeEinsatz(einsatz, findePerson(daten, einsatz.angestellteId)),
        async tue() {
          await u.ruf('DELETE', `${PFAD}/einsaetze/${id}`)
          return {
            ergebnis: { geloescht: true },
            pfad: '/putzhilfe',
            rueckgaengig: {
              schritte: [
                { methode: 'POST', pfad: `${PFAD}/einsaetze`, koerper: einsatzFelder(einsatz) },
              ],
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'lohnmonat_abschliessen',
    betrifft: ['putzhilfe', 'documents'],
    beschreibung:
      'Schliesst einen Monat ab: Die Lohnabrechnung wird festgehalten und als PDF in den Dokumenten abgelegt. Danach lassen sich die Einsätze dieses Monats nicht mehr ändern.',
    eingabe: z.object({ person_id: personFeld, jahr, monat }),
    async bereite(eingabe, u) {
      const daten = await lade(u.ruf)
      const person = findePerson(daten, eingabe.person_id)
      const eintrag = auswerten(daten, person, eingabe.jahr).monate[eingabe.monat - 1]
      const wann = `${monthName(eingabe.monat)} ${eingabe.jahr}`
      if (eintrag?.abschluss) throw new WerkzeugFehler(`${wann} ist bereits abgeschlossen.`)
      const abrechnung = eintrag?.abrechnung
      if (!abrechnung) throw new WerkzeugFehler(`Für ${wann} sind keine Einsätze erfasst.`)
      return {
        titel: `Lohn ${wann} abschliessen`,
        zeilen: zeilen(
          ['Person', vollerName(person)],
          ['Stunden', `${formatStunden(abrechnung.minuten)} h`],
          ['Bruttolohn', franken(abrechnung.bruttoCents)],
          ['Abzüge', franken(-abrechnung.abzuegeCents)],
          ['Auszahlung', franken(abrechnung.auszahlungCents)],
        ),
        async tue() {
          const { daten: nachher, documentId } = await u.ruf<PutzhilfeAblage>(
            'POST',
            `${PFAD}/abschluesse`,
            { angestellteId: person.id, year: eingabe.jahr, month: eingabe.monat },
          )
          const { id } = findeAbschluss(nachher, person.id, eingabe.jahr, eingabe.monat)
          return {
            ergebnis: { auszahlung_chf: abrechnung.auszahlungCents / 100, dokument_id: documentId },
            meldung: 'Die Lohnabrechnung liegt in den Dokumenten.',
            pfad: '/putzhilfe',
            rueckgaengig: {
              schritte: [
                { methode: 'DELETE', pfad: `${PFAD}/abschluesse/${id}` },
                { methode: 'DELETE', pfad: `/api/documents/${documentId}` },
              ],
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'lohnmonat_oeffnen',
    heikel: true,
    betrifft: ['putzhilfe'],
    beschreibung:
      'Hebt den Abschluss eines Monats auf, um etwas zu korrigieren. Das schon abgelegte PDF bleibt in den Dokumenten.',
    eingabe: z.object({ person_id: personFeld, jahr, monat }),
    async bereite(eingabe, u) {
      const daten = await lade(u.ruf)
      const person = findePerson(daten, eingabe.person_id)
      const abschluss = findeAbschluss(daten, person.id, eingabe.jahr, eingabe.monat)
      return {
        titel: `Abschluss ${monthName(eingabe.monat)} ${eingabe.jahr} aufheben`,
        zeilen: zeilen(
          ['Person', vollerName(person)],
          ['Auszahlung', franken(abschluss.abrechnung.auszahlungCents)],
          ['Bezahlt am', abschluss.bezahltAm && tag(abschluss.bezahltAm)],
          ['PDF', 'bleibt in den Dokumenten'],
        ),
        async tue() {
          await u.ruf('DELETE', `${PFAD}/abschluesse/${abschluss.id}`)
          return { ergebnis: { wieder_offen: true }, pfad: '/putzhilfe' }
        },
      }
    },
  }),

  schreibend({
    name: 'lohn_bezahlt',
    betrifft: ['putzhilfe'],
    beschreibung:
      'Hält fest, wann der Lohn eines abgeschlossenen Monats überwiesen wurde. null: doch noch nicht bezahlt. Überweist selbst nichts.',
    eingabe: z.object({ person_id: personFeld, jahr, monat, bezahlt_am: datum.nullable() }),
    async bereite(eingabe, u) {
      const daten = await lade(u.ruf)
      const person = findePerson(daten, eingabe.person_id)
      const abschluss = findeAbschluss(daten, person.id, eingabe.jahr, eingabe.monat)
      const pfad = `${PFAD}/abschluesse/${abschluss.id}/bezahlt`
      return {
        titel: `Lohn ${monthName(eingabe.monat)} ${eingabe.jahr}`,
        zeilen: zeilen(
          ['Person', vollerName(person)],
          ['Auszahlung', franken(abschluss.abrechnung.auszahlungCents)],
          ['Bezahlt am', eingabe.bezahlt_am ? tag(eingabe.bezahlt_am) : 'noch nicht'],
        ),
        async tue() {
          await u.ruf('PUT', pfad, { bezahltAm: eingabe.bezahlt_am })
          return {
            ergebnis: { gespeichert: true },
            pfad: '/putzhilfe',
            rueckgaengig: {
              schritte: [{ methode: 'PUT', pfad, koerper: { bezahltAm: abschluss.bezahltAm } }],
              unveraendert: {
                pfad: PFAD,
                feld: 'abschluesse',
                wo: { id: abschluss.id },
                felder: ['bezahltAm'],
              },
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'ausgleichskasse_speichern',
    betrifft: ['putzhilfe'],
    beschreibung:
      'Hält zu einem Jahr fest, wann die Lohnmeldung an die Ausgleichskasse (AKB) ging, wie hoch ihre Rechnung war und wann sie bezahlt wurde. Nur Angegebenes ändert sich.',
    eingabe: z.object({
      jahr,
      gemeldet_am: datum.nullable().optional(),
      rechnung_chf: chf.nullable().optional(),
      rechnung_bezahlt_am: datum.nullable().optional(),
    }),
    async bereite(eingabe, u) {
      const daten = await lade(u.ruf)
      const bisher = daten.jahre.find((eintrag) => eintrag.year === eingabe.jahr)
      const vorher = {
        gemeldetAm: bisher?.gemeldetAm ?? null,
        rechnungCents: bisher?.rechnungCents ?? null,
        rechnungBezahltAm: bisher?.rechnungBezahltAm ?? null,
      }
      const { gemeldet_am, rechnung_chf, rechnung_bezahlt_am } = eingabe
      const neu = ohneUndefiniertes({
        gemeldetAm: gemeldet_am,
        rechnungCents: typeof rechnung_chf === 'number' ? rappen(rechnung_chf) : rechnung_chf,
        rechnungBezahltAm: rechnung_bezahlt_am,
      })
      verlangeAenderung(neu)
      const zeige = (wert: string | null | undefined) => (wert ? tag(wert) : wert === null && '–')
      const pfad = `${PFAD}/jahre/${eingabe.jahr}`
      return {
        titel: `Ausgleichskasse ${eingabe.jahr}`,
        zeilen: zeilen(
          ['Lohnmeldung', zeige(gemeldet_am)],
          ['Rechnung', typeof rechnung_chf === 'number' ? franken(rappen(rechnung_chf)) : rechnung_chf === null && '–'],
          ['Bezahlt am', zeige(rechnung_bezahlt_am)],
        ),
        async tue() {
          await u.ruf('PUT', pfad, { ...vorher, ...neu })
          return {
            ergebnis: { gespeichert: true },
            pfad: '/putzhilfe',
            rueckgaengig: {
              schritte: [{ methode: 'PUT', pfad, koerper: vorher }],
              unveraendert: {
                pfad: PFAD,
                feld: 'jahre',
                wo: { year: eingabe.jahr },
                felder: ['gemeldetAm', 'rechnungCents', 'rechnungBezahltAm'],
              },
            },
          }
        },
      }
    },
  }),

  schreibend({
    name: 'jahresabrechnung_ablegen',
    betrifft: ['putzhilfe', 'documents'],
    beschreibung:
      'Erstellt die Jahresabrechnung der Putzhilfe als PDF und legt sie in den Dokumenten ab.',
    eingabe: z.object({ person_id: personFeld, jahr }),
    async bereite(eingabe, u) {
      const daten = await lade(u.ruf)
      const person = findePerson(daten, eingabe.person_id)
      const { summe } = auswerten(daten, person, eingabe.jahr)
      if (summe.minuten === 0) {
        throw new WerkzeugFehler(`Für ${eingabe.jahr} sind keine Einsätze erfasst.`)
      }
      return {
        titel: `Jahresabrechnung ${eingabe.jahr} ablegen`,
        zeilen: zeilen(
          ['Person', vollerName(person)],
          ['Stunden', `${formatStunden(summe.minuten)} h`],
          ['Bruttolohn', franken(summe.bruttoCents)],
          ['Ausbezahlt', franken(summe.auszahlungCents)],
        ),
        async tue() {
          const { documentId, bereitsAbgelegt } = await u.ruf<PutzhilfeAblage>(
            'POST',
            `${PFAD}/jahre/${eingabe.jahr}/abrechnung`,
            { angestellteId: person.id },
          )
          const schritte: Schritt[] = [{ methode: 'DELETE', pfad: `/api/documents/${documentId}` }]
          return {
            ergebnis: { dokument_id: documentId },
            pfad: `/dokumente/${documentId}`,
            // Lag sie schon da, gehört sie nicht zu diesem Auftrag und bleibt.
            ...(bereitsAbgelegt
              ? { meldung: 'Sie lag schon in den Dokumenten.' }
              : { rueckgaengig: { schritte } }),
          }
        },
      }
    },
  }),
]
