import { linkAnzeige, ohneDoppelte, type QrLink } from '../lib/qrLink'
import { ExternalIcon, QrIcon } from './icons'

/**
 * Die QR-Codes eines Dokuments als Links – zwei Wege zum selben Ziel.
 *
 * Auf dem Bildschirm lässt sich ein QR-Code nicht scannen, schon gar nicht mit
 * dem Handy, auf dem er gerade zu sehen ist. Also liest ihn der Server, und
 * hier wird er zum Link: als Markierung auf dem Code selbst in der Vorschau
 * und als Zeile darunter, wo die Adresse ausgeschrieben steht. Die Zeile ist
 * der verlässliche Weg – gross genug für den Daumen, und man sieht, wohin es
 * geht, bevor man tippt.
 *
 * Geöffnet wird im Browser, nicht in der App: Die fremde Seite hat im Manager
 * nichts zu suchen. `noopener` trennt sie von diesem Fenster, `noreferrer`
 * verrät ihr nicht, woher man kommt.
 */

/** Die Zeilen unter der Vorschau. */
export function QrLinkListe({ links }: { links: QrLink[] }) {
  const eindeutig = ohneDoppelte(links)
  if (eindeutig.length === 0) return null
  const mehrereSeiten = new Set(links.map((eintrag) => eintrag.seite)).size > 1

  return (
    <ul className="space-y-2" aria-label="Links aus QR-Codes">
      {eindeutig.map((eintrag) => (
        <li key={eintrag.link}>
          <a
            href={eintrag.link}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-14 items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-2 transition active:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:active:bg-slate-800"
          >
            <QrIcon className="size-5 text-slate-500 dark:text-slate-400" />
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-slate-500 dark:text-slate-400">
                Link aus dem QR-Code{mehrereSeiten ? ` · Seite ${eintrag.seite}` : ''}
              </span>
              <span className="block truncate text-sm font-medium text-brand-700 dark:text-brand-300">
                {linkAnzeige(eintrag.link)}
              </span>
            </span>
            <ExternalIcon className="size-5 text-slate-400" />
          </a>
        </li>
      ))}
    </ul>
  )
}

/**
 * Die Markierungen auf den Codes einer Seite.
 *
 * Muss in einem Rahmen stehen, der genau so gross ist wie das angezeigte Bild
 * (`relative`) – die Lage ist in Anteilen der Seite angegeben und wird hier
 * zu Prozenten. Die Tippfläche ist mindestens 44 Punkte gross, auch wenn der
 * Code auf dem Handy kleiner erscheint: Sonst trifft man daneben und öffnet
 * die Datei statt des Links.
 */
export function QrMarken({ links, seite }: { links: QrLink[]; seite: number }) {
  return (
    <>
      {links.map((eintrag, index) => {
        const lage = eintrag.lage
        if (eintrag.seite !== seite || !lage) return null
        return (
          <a
            key={`${eintrag.link}-${index}`}
            href={eintrag.link}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Link aus dem QR-Code öffnen: ${linkAnzeige(eintrag.link)}`}
            title={linkAnzeige(eintrag.link)}
            className="group absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center"
            style={{
              left: `${(lage.x + lage.breite / 2) * 100}%`,
              top: `${(lage.y + lage.hoehe / 2) * 100}%`,
              width: `max(2.75rem, ${lage.breite * 100 + 2}%)`,
              height: `max(2.75rem, ${lage.hoehe * 100 + 2}%)`,
            }}
          >
            <span className="absolute inset-0 rounded-lg bg-brand-500/15 ring-2 ring-brand-500 transition group-active:bg-brand-500/30 dark:ring-brand-400" />
            <span className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full bg-brand-700 text-white shadow dark:bg-brand-400 dark:text-slate-900">
              <ExternalIcon className="size-3.5" />
            </span>
          </a>
        )
      })}
    </>
  )
}
