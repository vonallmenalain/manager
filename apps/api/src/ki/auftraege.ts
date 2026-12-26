/**
 * Aufträge aus dem Android-Widget, bis die App sie abholt.
 *
 * Das Widget führt nichts selbst aus. Es hinterlegt den Text hier und öffnet
 * die Seite „KI Assistent" mit der Kennung; dort stellt ihn die App mit der
 * Sitzung der Person. So bleibt der Schlüssel des Widgets schwach: Er kann
 * Aufträge abgeben, aber weder Antworten lesen noch etwas ausführen.
 *
 * Und die Seite nimmt keinen Text aus der Adresse. Sonst könnte jede fremde
 * Webseite mit einem Verweis Aufträge erteilen, bei „Direkt ausführen" sogar
 * ohne Bestätigung.
 *
 * Im Speicher statt in der Datenbank: Ein Auftrag liegt nur Sekunden da.
 */
import type { KiAuftrag } from '@manager/shared'

import { hashSchluessel, neuerSchluessel } from '../lib/widget.js'

/** Lang genug, um sich unterwegs noch anzumelden. */
export const AUFTRAG_GUELTIG_MS = 10 * 60 * 1000
/** Mehr behält der Server je Person nicht. Der älteste fällt weg. */
export const AUFTRAEGE_MAX = 5

interface Hinterlegt {
  userId: string
  bis: number
  auftrag: KiAuftrag
}

export function auftraege(jetzt: () => number = Date.now) {
  const liegt = new Map<string, Hinterlegt>()

  return {
    /** Legt einen Auftrag hin und gibt die Kennung zurück, mit der er sich abholen lässt. */
    hinterlege(userId: string, auftrag: KiAuftrag): string {
      const t = jetzt()
      for (const [hash, eintrag] of liegt) if (eintrag.bis <= t) liegt.delete(hash)
      const eigene = [...liegt].filter(([, eintrag]) => eintrag.userId === userId)
      for (const [hash] of eigene.slice(0, Math.max(0, eigene.length - AUFTRAEGE_MAX + 1))) {
        liegt.delete(hash)
      }
      const id = neuerSchluessel()
      liegt.set(hashSchluessel(id), { userId, bis: t + AUFTRAG_GUELTIG_MS, auftrag })
      return id
    },

    /** Den Auftrag, einmal und nur für die Person, die ihn hinterlegt hat. */
    hole(id: string, userId: string): KiAuftrag | null {
      const hash = hashSchluessel(id)
      const eintrag = liegt.get(hash)
      if (!eintrag || eintrag.userId !== userId) return null
      liegt.delete(hash)
      return eintrag.bis > jetzt() ? eintrag.auftrag : null
    },
  }
}

export const abzuholen = auftraege()
