import { writeFile } from 'node:fs/promises'

import { buildSearchText, type Bereich, type QrFund } from '@manager/shared'
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'

import { db } from '../db/index.js'
import { documents, type DocumentRow } from '../db/schema.js'
import { env } from '../env.js'
import { resolveInStorage, textSidecarPath } from '../lib/storage.js'
import { extractText, KeinTextError, resolveLanguages, tidyText } from './extract.js'
import { qrCodesLesen } from './qr.js'
import { MAX_UNREADABLE_SHARE, unreadableShare } from './text-quality.js'

/** Nach drei erfolglosen Anläufen bringt ein vierter erfahrungsgemäss nichts. */
const MAX_ATTEMPTS = 3

/**
 * Wie lange gewartet wird, wenn nichts zu tun ist. Kurz genug, dass ein
 * Dokument kurz nach dem Upload erkannt ist, lang genug, dass ein NAS im
 * Leerlauf nichts davon merkt. Ein Upload weckt den Worker ohnehin sofort.
 */
const IDLE_INTERVAL_MS = 15_000

export class OcrWorker {
  #log: FastifyBaseLogger
  #languages: string | null = null
  #running = false
  #stopped = false
  #timer: NodeJS.Timeout | null = null
  #wakeUp: (() => void) | null = null

  constructor(log: FastifyBaseLogger) {
    this.#log = log.child({ component: 'ocr' })
  }

  async start(): Promise<void> {
    await this.#repariereUnlesbaren()

    try {
      this.#languages = await resolveLanguages(env.OCR_LANGUAGES)
      this.#log.info({ languages: this.#languages }, 'Texterkennung bereit')
    } catch (error) {
      // Ohne Tesseract läuft die App weiter – nur eben ohne Texterkennung.
      // Das ist deutlich besser, als den Start zu verweigern. Die Suche nach
      // QR-Codes braucht Tesseract nicht und läuft trotzdem.
      this.#log.error(
        { err: error },
        'Texterkennung nicht verfügbar, Dokumente bleiben ohne erkannten Text',
      )
    }

    void this.#loop()
  }

  /**
   * Schickt Dokumente erneut durch die Erkennung, deren Text unlesbar ist.
   *
   * Eine Zeit lang hat `pdftotext` bei Rechnungen mit eigenwilligen Schriften
   * Zeichen aus dem privaten Unicode-Bereich geliefert, und die galten als
   * gelesen. Ebenso bei PDFs aus dem Browser, deren Text der eigene Leser mit
   * Nullzeichen durchsetzt hat. Diese Dokumente sind über ihren Inhalt nicht
   * auffindbar, und von selbst würde sich das nie ändern: Ihr Zustand steht auf
   * „fertig".
   *
   * Läuft bei jedem Start und ist danach ein Leerlauf – ein Dokument, das
   * einmal richtig gelesen wurde, fällt hier nie wieder auf.
   */
  async #repariereUnlesbaren(): Promise<void> {
    // Die ersten paar hundert Zeichen genügen für das Urteil; den ganzen Text
    // aller Dokumente in den Speicher zu holen wäre Aufwand ohne Gewinn.
    const kandidaten = await db
      .select({ id: documents.id, probe: sql<string>`substr(${documents.ocrText}, 1, 400)` })
      .from(documents)
      .where(and(eq(documents.ocrStatus, 'done'), isNotNull(documents.ocrText)))

    const betroffen = kandidaten
      .filter((zeile) => zeile.probe && unreadableShare(zeile.probe) > MAX_UNREADABLE_SHARE)
      .map((zeile) => zeile.id)

    if (betroffen.length === 0) return

    await db
      .update(documents)
      .set({ ocrStatus: 'pending', ocrText: null, ocrMethod: null, ocrError: null, ocrAttempts: 0 })
      .where(inArray(documents.id, betroffen))

    this.#log.info(
      { anzahl: betroffen.length },
      'Dokumente mit unlesbarem Text werden erneut gelesen',
    )
  }

  /** Nach einem Upload aufrufen, damit nicht bis zum nächsten Durchlauf gewartet wird. */
  notify(): void {
    this.#wakeUp?.()
  }

  async stop(): Promise<void> {
    this.#stopped = true
    if (this.#timer) clearTimeout(this.#timer)
    this.#wakeUp?.()
  }

  async #loop(): Promise<void> {
    while (!this.#stopped) {
      let didWork = false
      try {
        // Der Text zuerst: Er macht ein Dokument auffindbar. Die QR-Codes
        // kommen dran, wenn dafür nichts mehr wartet.
        didWork = (await this.#processNext()) || (await this.#qrNaechstes())
      } catch (error) {
        this.#log.error({ err: error }, 'Unerwarteter Fehler im Durchlauf')
      }

      // Solange etwas zu tun war, direkt weitermachen; erst danach schlafen.
      if (!didWork) await this.#sleep()
    }
  }

  #sleep(): Promise<void> {
    return new Promise((resolve) => {
      this.#wakeUp = () => {
        this.#wakeUp = null
        if (this.#timer) clearTimeout(this.#timer)
        resolve()
      }
      this.#timer = setTimeout(() => {
        this.#wakeUp = null
        resolve()
      }, IDLE_INTERVAL_MS)
      this.#timer.unref()
    })
  }

  async #claimNext(): Promise<DocumentRow | undefined> {
    const candidates = await db
      .select()
      .from(documents)
      .where(
        and(
          isNull(documents.deletedAt),
          or(
            eq(documents.ocrStatus, 'pending'),
            // Ein Lauf, der beim Herunterfahren mitten drin war, steht sonst
            // für immer auf 'running'.
            and(eq(documents.ocrStatus, 'running'), lt(documents.ocrAttempts, MAX_ATTEMPTS)),
          ),
        ),
      )
      .orderBy(asc(documents.uploadedAt))
      .limit(1)

    const candidate = candidates[0]
    if (!candidate) return undefined

    await db
      .update(documents)
      .set({ ocrStatus: 'running', ocrAttempts: candidate.ocrAttempts + 1 })
      .where(eq(documents.id, candidate.id))

    return candidate
  }

  async #processNext(): Promise<boolean> {
    if (this.#running || !this.#languages) return false
    this.#running = true

    try {
      const document = await this.#claimNext()
      if (!document) return false

      const started = Date.now()
      try {
        const result = await extractText(
          resolveInStorage(document.bereich as Bereich, document.storagePath),
          document.mimeType,
          this.#languages,
        )
        const text = tidyText(result.text)

        // Der erkannte Text landet zusätzlich als .txt neben dem Original.
        // Damit ist er auch dann noch lesbar und durchsuchbar, wenn man die
        // Ablage direkt über die Dateifreigabe durchsieht.
        const sidecar = textSidecarPath(document.storagePath)
        try {
          await writeFile(
            resolveInStorage(document.bereich as Bereich, sidecar),
            text,
            'utf8',
          )
        } catch (error) {
          this.#log.warn({ err: error, documentId: document.id }, 'Textdatei nicht geschrieben')
        }

        await db
          .update(documents)
          .set({
            ocrStatus: 'done',
            ocrText: text,
            ocrMethod: result.method,
            ocrError: null,
            ocrFinishedAt: new Date().toISOString(),
            // Der erkannte Text fliesst in dieselbe Suchspalte wie die
            // Metadaten – die Suche muss dadurch nichts anders machen.
            searchText: buildSearchText({
              title: document.title,
              vendor: document.vendor,
              notes: document.notes,
              ocrText: text,
            }),
          })
          .where(eq(documents.id, document.id))

        this.#log.info(
          {
            documentId: document.id,
            method: result.method,
            pages: result.pages,
            chars: text.length,
            ms: Date.now() - started,
          },
          'Text erkannt',
        )
      } catch (error) {
        // Aus dieser Art Datei gibt es nichts zu lesen – das wird beim nächsten
        // Versuch nicht anders. „Kein Text" statt dreier Anläufe und am Ende
        // „fehlgeschlagen".
        if (error instanceof KeinTextError) {
          await db
            .update(documents)
            .set({
              ocrStatus: 'skipped',
              ocrError: error.message.slice(0, 500),
              ocrFinishedAt: new Date().toISOString(),
            })
            .where(eq(documents.id, document.id))
          this.#log.info({ documentId: document.id }, 'Kein Text lesbar – übersprungen')
          return true
        }

        const message = error instanceof Error ? error.message : String(error)
        const attempts = document.ocrAttempts + 1
        const exhausted = attempts >= MAX_ATTEMPTS

        await db
          .update(documents)
          .set({
            // Nicht erschöpft: zurück in die Warteschlange für den nächsten Durchlauf.
            ocrStatus: exhausted ? 'failed' : 'pending',
            ocrError: message.slice(0, 500),
            ocrFinishedAt: exhausted ? new Date().toISOString() : null,
          })
          .where(eq(documents.id, document.id))

        this.#log[exhausted ? 'error' : 'warn'](
          { documentId: document.id, attempts, err: error },
          exhausted ? 'Texterkennung endgültig fehlgeschlagen' : 'Texterkennung fehlgeschlagen',
        )
      }

      return true
    } finally {
      this.#running = false
    }
  }

  /**
   * Sucht im nächsten Dokument nach QR-Codes.
   *
   * Das jüngste zuerst: Wer gerade einen Brief abgelegt hat, wartet auf genau
   * diesen. Dokumente von vor der Einführung kommen danach von selbst an die
   * Reihe – bei ihnen steht `qrCodes` noch auf `null`.
   *
   * Nur der Haushalt: In der DocBase zeigt bisher nichts die Codes an, und
   * die Sammlung durchzurechnen kostete das NAS Zeit für nichts. Ihre
   * Dokumente bleiben auf `null` und kommen dran, sobald es dort gebraucht
   * wird.
   */
  async #qrNaechstes(): Promise<boolean> {
    if (this.#running) return false
    this.#running = true

    try {
      const [document] = await db
        .select()
        .from(documents)
        .where(
          and(
            isNull(documents.qrCodes),
            isNull(documents.deletedAt),
            eq(documents.bereich, 'manager'),
          ),
        )
        .orderBy(desc(documents.uploadedAt))
        .limit(1)
      if (!document) return false

      const started = Date.now()
      let funde: QrFund[] = []
      try {
        funde = await qrCodesLesen(
          resolveInStorage(document.bereich as Bereich, document.storagePath),
          document.mimeType,
        )
      } catch (error) {
        // Ein zweiter Anlauf fände in derselben Datei dasselbe nicht: Die
        // Suche gilt als erledigt, ohne Code. Sonst stünde das Dokument bei
        // jedem Durchlauf wieder vorne.
        this.#log.warn({ err: error, documentId: document.id }, 'QR-Codes nicht lesbar')
      }

      // Nur speichern, wenn die Datei noch dieselbe ist: Wurde sie inzwischen
      // zugeschnitten, gehören die Funde zum alten Bild – das neue kommt
      // ohnehin wieder an die Reihe.
      await db
        .update(documents)
        .set({ qrCodes: JSON.stringify(funde) })
        .where(and(eq(documents.id, document.id), eq(documents.sha256, document.sha256)))

      this.#log.info(
        { documentId: document.id, anzahl: funde.length, ms: Date.now() - started },
        'Nach QR-Codes gesucht',
      )
      return true
    } finally {
      this.#running = false
    }
  }
}
