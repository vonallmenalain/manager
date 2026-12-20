import { fileKindLabel } from '@manager/shared'
import { useEffect, useState } from 'react'

import { CropDialog } from './CropDialog'
import { QrMarken } from './QrLinks'
import type { QrLink } from '../lib/qrLink'
import {
  fileUrl,
  useFileBlobUrl,
  usePrefetchPreviewPage,
  usePreviewInfo,
  usePreviewPageUrl,
} from '../lib/documents'

/**
 * Die Vorschau eines Dokuments.
 *
 * Zwei getrennte Wege, weil ein Browser mit den beiden Dateiarten sehr
 * unterschiedlich umgeht:
 *
 *   Bilder  – kann er selbst darstellen. Sie werden über fetch() geholt und
 *             als blob:-Adresse angezeigt, nicht direkt von der API-Adresse:
 *             Letztere verbietet die Sicherheitsrichtlinie der Seite (img-src
 *             erlaubt nur die eigene Herkunft), weshalb bisher nur das kaputte
 *             Bildsymbol zu sehen war.
 *   PDFs    – kann er auf dem Handy gerade nicht darstellen. Chrome auf
 *             Android hat keinen eingebauten Betrachter, in einer
 *             installierten PWA erst recht nicht. Deshalb rastert der Server
 *             die Seiten zu Bildern, und die Vorschau blättert durch sie.
 *
 * Hier hängt auch das nachträgliche Zuschneiden: Was gezeigt wird, ist genau
 * das, was zugeschnitten werden soll – und es ist bereits geladen. Ein eigener
 * Weg dorthin müsste dasselbe Bild ein zweites Mal holen.
 */
export function DocumentPreview({
  id,
  mimeType,
  title,
  zuschneidbar = false,
  akzent = 'bg-brand-500',
  qrLinks = [],
}: {
  id: string
  mimeType: string
  title: string
  /** Zeigt den Knopf „Zuschneiden" – im Bearbeitungsmodus. */
  zuschneidbar?: boolean
  /** Farbe des bestätigenden Knopfes beim Zuschneiden. */
  akzent?: string
  /** QR-Codes mit Link: Auf der Vorschau lassen sie sich antippen. */
  qrLinks?: QrLink[]
}) {
  const info = usePreviewInfo(id)

  if (info.isPending) return <PreviewFrame><Spinner /></PreviewFrame>

  // Fällt die Abfrage aus, bleibt die alte Unterscheidung anhand des Dateityps:
  // ein Bild versuchen wir trotzdem, alles andere nicht.
  const kind = info.data?.kind ?? (mimeType.startsWith('image/') ? 'image' : 'none')

  if (kind === 'image') {
    return (
      <ImagePreview
        id={id}
        title={title}
        mimeType={mimeType}
        zuschneidbar={zuschneidbar}
        akzent={akzent}
        qrLinks={qrLinks}
      />
    )
  }
  if (kind === 'pdf') {
    const pages = info.data?.pages ?? 1
    return (
      <PdfPreview
        id={id}
        pages={pages}
        // Ohne Angabe wird angenommen, dass alles gerastert ist – dann bleibt
        // das Zuschneiden erlaubt, wie vor dieser Unterscheidung auch.
        totalPages={info.data?.totalPages ?? pages}
        title={title}
        zuschneidbar={zuschneidbar}
        akzent={akzent}
        qrLinks={qrLinks}
      />
    )
  }
  return <NoPreview id={id} art={fileKindLabel(mimeType)} />
}

function ImagePreview({
  id,
  title,
  mimeType,
  zuschneidbar,
  akzent,
  qrLinks,
}: {
  id: string
  title: string
  mimeType: string
  zuschneidbar: boolean
  akzent: string
  qrLinks: QrLink[]
}) {
  const { url, blob, isLoading, isError } = useFileBlobUrl(id, true)
  // HEIC von einem iPhone oder ein TIFF vom Scanner: Der Server liefert die
  // Datei anstandslos, nur kann sie nicht jeder Browser zeichnen. Das merkt
  // man erst, wenn das <img> aufgibt.
  const [undecodable, setUndecodable] = useState(false)

  useEffect(() => {
    setUndecodable(false)
  }, [url])

  if (isError || undecodable) return <NoPreview id={id} />
  if (isLoading || !url) return <PreviewFrame><Spinner /></PreviewFrame>

  // Der Tap führt bewusst auf die API-Adresse und nicht auf die blob:-Adresse:
  // Eine gewöhnliche Navigation darf dorthin, und das Bild landet damit im
  // Betrachter des Systems statt in einem Tab, der nach dem Neuladen leer ist.
  return (
    <div className="space-y-2">
      <Seitenbild
        id={id}
        src={url}
        alt={title}
        onError={() => setUndecodable(true)}
        qrLinks={qrLinks}
        seite={1}
      />
      {zuschneidbar ? (
        <CropButton
          documentId={id}
          title={title}
          mimeType={mimeType}
          pages={1}
          sourceUrl={url}
          // Die Datei selbst und nicht nur ihre Adresse: Aus einer
          // blob:-Adresse darf die Seite nichts lesen, das verbietet
          // `connect-src`. Sie ist zum Anzeigen da.
          sourceBlob={blob}
          akzent={akzent}
        />
      ) : null}
    </div>
  )
}

function PdfPreview({
  id,
  pages,
  totalPages,
  title,
  zuschneidbar,
  akzent,
  qrLinks,
}: {
  id: string
  pages: number
  /** Die wahre Seitenzahl; `pages` ist bei sehr langen PDFs gedeckelt. */
  totalPages: number
  title: string
  zuschneidbar: boolean
  akzent: string
  qrLinks: QrLink[]
}) {
  const [page, setPage] = useState(1)
  const { url, isLoading, isError } = usePreviewPageUrl(id, page, true)

  // Die nächste Seite still im Hintergrund holen, damit das Blättern nicht
  // jedes Mal an einem Ladebalken hängt.
  usePrefetchPreviewPage(id, page + 1, page < pages)

  if (isError) return <NoPreview id={id} />

  return (
    <div className="space-y-2">
      {isLoading || !url ? (
        <PreviewFrame>
          <Spinner />
        </PreviewFrame>
      ) : (
        <Seitenbild
          id={id}
          src={url}
          alt={`${title} – Seite ${page} von ${pages}`}
          qrLinks={qrLinks}
          seite={page}
        />
      )}

      {pages > 1 ? (
        <div className="flex items-center justify-center gap-2">
          <PageButton
            label="Vorherige Seite"
            disabled={page <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            <path d="m14 6-6 6 6 6" />
          </PageButton>
          <span className="min-w-28 text-center text-sm tabular-nums text-slate-500 dark:text-slate-400">
            Seite {page} von {pages}
          </span>
          <PageButton
            label="Nächste Seite"
            disabled={page >= pages}
            onClick={() => setPage((current) => Math.min(pages, current + 1))}
          >
            <path d="m10 6 6 6-6 6" />
          </PageButton>
        </div>
      ) : null}

      {/* Zuschneiden setzt voraus, dass jede Seite als Bild vorliegt. Bei
          einem sehr langen PDF ist die Vorschau gedeckelt – dann fielen die
          übrigen Seiten still unter den Tisch, und das wäre schlimmer als
          ein fehlender Knopf. */}
      {zuschneidbar && totalPages > pages ? (
        <p className="rounded-xl border border-slate-200 px-3 py-2 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
          Zuschneiden ist hier nicht möglich: Das Dokument hat {totalPages} Seiten, die Vorschau
          reicht bis Seite {pages}.
        </p>
      ) : zuschneidbar && url ? (
        <CropButton
          documentId={id}
          title={title}
          mimeType="application/pdf"
          pages={pages}
          sourceUrl={url}
          akzent={akzent}
        />
      ) : null}
    </div>
  )
}

/**
 * Eine Seite als Bild – zum Antippen, und mit den QR-Codes darauf.
 *
 * Der Rahmen füllt die Breite, das Bild darin behält sein Seitenverhältnis.
 * Um das Bild selbst liegt ein zweiter, genau gleich grosser Rahmen: An ihm
 * richten sich die Markierungen der QR-Codes aus, die in Anteilen der Seite
 * angegeben sind. Mit `object-contain` auf einem breiten Bild wüssten sie
 * nicht, wo die Seite im leeren Rand beginnt.
 */
function Seitenbild({
  id,
  src,
  alt,
  onError,
  qrLinks,
  seite,
}: {
  id: string
  src: string
  alt: string
  onError?: () => void
  qrLinks: QrLink[]
  seite: number
}) {
  return (
    <div className="flex justify-center overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900">
      <div className="relative max-w-full">
        <a href={fileUrl(id)} target="_blank" rel="noreferrer" className="block">
          <img src={src} alt={alt} onError={onError} className="block max-h-96 max-w-full" />
        </a>
        <QrMarken links={qrLinks} seite={seite} />
      </div>
    </div>
  )
}

/**
 * Der Weg ins Zuschneiden – samt der Rückfrage davor.
 *
 * Die Rückfrage steht hier und nicht im Fenster selbst: Wer sie liest, hat
 * noch nichts gezogen und verliert durch ein „Abbrechen" keine Arbeit.
 */
function CropButton({
  documentId,
  title,
  mimeType,
  pages,
  sourceUrl,
  sourceBlob,
  akzent,
}: {
  documentId: string
  title: string
  mimeType: string
  pages: number
  sourceUrl: string
  /** Nur bei einem Bild: die Datei selbst, aus der zugeschnitten wird. */
  sourceBlob?: Blob
  akzent: string
}) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (
            window.confirm(
              'Zuschneiden ersetzt die gespeicherte Datei – das Original ist danach weg. Fortfahren?',
            )
          ) {
            setOpen(true)
          }
        }}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-600 transition active:bg-black/5 dark:border-slate-700 dark:text-slate-300 dark:active:bg-white/10"
      >
        <svg className="size-5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 2v14a2 2 0 0 0 2 2h14" />
            <path d="M2 6h14a2 2 0 0 1 2 2v14" />
          </g>
        </svg>
        Zuschneiden
      </button>

      {open ? (
        <CropDialog
          documentId={documentId}
          title={title}
          mimeType={mimeType}
          pages={pages}
          sourceUrl={sourceUrl}
          sourceBlob={sourceBlob}
          akzent={akzent}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  )
}

function PageButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string
  disabled: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      // min-h-11: Auf dem Handy muss der Knopf mit dem Daumen zu treffen sein.
      className="grid size-11 min-h-11 place-items-center rounded-xl border border-slate-300 bg-white transition active:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900"
    >
      <svg className="size-5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <g stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {children}
        </g>
      </svg>
    </button>
  )
}

/**
 * Der Platzhalter, wenn sich nichts anzeigen lässt – mit dem Weg zur Datei.
 *
 * Bei Word, Excel & Co. ist das der Normalfall, keine Panne: Eine Vorschau
 * bräuchte ein Office auf dem Server. „Datei öffnen" gibt sie dem Gerät, das
 * sie mit der passenden App zeigt.
 */
function NoPreview({ id, art }: { id: string; art?: string }) {
  const office = art !== undefined && art !== 'PDF' && art !== 'Bild' && art !== 'Datei'
  return (
    <PreviewFrame>
      <p className="px-6 text-center text-sm text-slate-500 dark:text-slate-400">
        {office ? `${art} – hier ohne Vorschau.` : 'Vorschau hier nicht möglich –'}{' '}
        <a
          href={fileUrl(id)}
          target="_blank"
          rel="noreferrer"
          className="font-medium text-brand-700 underline dark:text-brand-300"
        >
          Datei öffnen
        </a>
      </p>
    </PreviewFrame>
  )
}

/** Fester Rahmen für Lade- und Fehlerzustand, damit nichts springt. */
function PreviewFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid h-64 place-items-center rounded-2xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900">
      {children}
    </div>
  )
}

function Spinner() {
  return (
    <span
      className="size-6 animate-spin rounded-full border-2 border-slate-300 border-t-transparent dark:border-slate-600 dark:border-t-transparent"
      role="status"
      aria-label="Vorschau wird geladen"
    />
  )
}
