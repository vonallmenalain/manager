import {
  arbeitsvertragDokument,
  jahresabrechnungDokument,
  lohnabrechnungDokument,
  personKopf,
  saetzeFuerJahr,
  werteJahrAus,
  type Dokument,
  type PutzhilfeDaten,
} from '@manager/shared'
import { useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

import { DokumentAnsicht } from '../components/DokumentAnsicht'
import { heuteIso } from '../lib/datum'
import { usePutzhilfe } from '../lib/putzhilfe'

/**
 * Die Druckansicht der Putzhilfe: Lohnabrechnung, Jahresabrechnung oder
 * Arbeitsvertrag als Blatt, ohne Kopf- und Navigationsleiste.
 *
 * Steht ausserhalb der App-Hülle, damit beim Drucken nur das Blatt aufs
 * Papier kommt. Der Inhalt ist derselbe wie im abgelegten PDF – beide
 * entstehen aus demselben Dokument.
 *
 * Adresse: /putzhilfe/druck?art=lohn&person=…&jahr=2027&monat=1
 *          /putzhilfe/druck?art=jahr&person=…&jahr=2027
 *          /putzhilfe/druck?art=vertrag&person=…
 */
export function PutzhilfeDruck() {
  const query = usePutzhilfe()
  const [params] = useSearchParams()

  const dokument = query.data ? dokumentAus(query.data, params, heuteIso()) : null

  useEffect(() => {
    if (dokument) document.title = dokument.titel
    return () => {
      document.title = 'Manager'
    }
  }, [dokument])

  return (
    <div className="min-h-dvh bg-slate-100 pb-10 dark:bg-slate-950 print:bg-white print:pb-0">
      <div className="pt-safe sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90 print:hidden">
        <div className="mx-auto flex w-full max-w-[210mm] items-center justify-between gap-3 px-4 py-3">
          <Link
            to="/putzhilfe"
            className="min-h-10 rounded-xl px-2 py-2 text-sm font-semibold text-brand-700 dark:text-brand-300"
          >
            ‹ Putzhilfe
          </Link>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!dokument}
            className="min-h-10 rounded-xl bg-brand-800 px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            Drucken
          </button>
        </div>
      </div>

      <div className="mx-auto max-w-[210mm] pt-4 sm:px-4 print:p-0">
        {query.isLoading ? (
          <div className="h-[60vh] animate-pulse bg-white/60 dark:bg-slate-900" />
        ) : dokument ? (
          <DokumentAnsicht dokument={dokument} />
        ) : (
          <p className="rounded-2xl bg-white p-6 text-sm text-slate-600 dark:bg-slate-900 dark:text-slate-300">
            Dieses Dokument gibt es nicht – vielleicht fehlen noch die Angaben zur Arbeitgeberin oder
            der Monat hat keine Einsätze.
          </p>
        )}
      </div>
    </div>
  )
}

/**
 * Baut das verlangte Dokument. Ein abgeschlossener Monat kommt aus seinem
 * festgehaltenen Stand – genau so, wie er ausgehändigt wurde.
 */
function dokumentAus(daten: PutzhilfeDaten, params: URLSearchParams, heute: string): Dokument | null {
  const person = daten.angestellte.find((p) => p.id === params.get('person'))
  if (!person) return null
  const art = params.get('art')
  const jahr = Number(params.get('jahr') ?? heute.slice(0, 4))

  if (art === 'lohn') {
    const monat = Number(params.get('monat'))
    const abschluss = daten.abschluesse.find(
      (a) => a.angestellteId === person.id && a.year === jahr && a.month === monat,
    )
    if (abschluss) {
      return lohnabrechnungDokument({
        abrechnung: abschluss.abrechnung,
        arbeitgeber: abschluss.arbeitgeber,
        person: abschluss.person,
        datum: abschluss.abgeschlossenAm.slice(0, 10),
      })
    }
    if (!daten.arbeitgeber) return null
    const auswertung = werteJahrAus({
      year: jahr,
      person,
      einsaetze: daten.einsaetze,
      abschluesse: daten.abschluesse,
      saetze: daten.saetze,
    })
    const abrechnung = auswertung.monate[monat - 1]?.abrechnung
    if (!abrechnung) return null
    return lohnabrechnungDokument({
      abrechnung,
      arbeitgeber: daten.arbeitgeber,
      person: personKopf(person),
      datum: heute,
    })
  }

  if (!daten.arbeitgeber) return null

  if (art === 'jahr') {
    const auswertung = werteJahrAus({
      year: jahr,
      person,
      einsaetze: daten.einsaetze,
      abschluesse: daten.abschluesse,
      saetze: daten.saetze,
    })
    if (auswertung.summe.minuten === 0) return null
    return jahresabrechnungDokument({
      auswertung,
      arbeitgeber: daten.arbeitgeber,
      person: personKopf(person),
      datum: heute,
    })
  }

  if (art === 'vertrag') {
    const stichtag = heute > person.eintritt ? heute : person.eintritt
    return arbeitsvertragDokument({
      arbeitgeber: daten.arbeitgeber,
      person,
      saetze: saetzeFuerJahr(Number(stichtag.slice(0, 4)), daten.saetze),
      datum: heute,
    })
  }

  return null
}
