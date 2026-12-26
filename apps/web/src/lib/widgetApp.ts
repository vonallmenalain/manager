/**
 * Die Android-App «Manager Widget» (Ordner android/ im Repo): Widgets für den
 * Startbildschirm – Einkaufsliste, Notizen, Neue Notiz und KI Assistent.
 *
 * Die App spricht nicht mit der Sitzung der Web-App, sondern mit einem eigenen
 * Schlüssel, der nur /api/widget/* öffnet. Verbunden wird so:
 *
 * 1. Die App öffnet den Manager mit `?widget-verbinden=<Zufallswert>`.
 * 2. Hier (angemeldet) holt man einen Einmal-Code und schickt Code und
 *    Zufallswert per `intent://` zurück – nur an das Paket der App.
 * 3. Die App prüft den Zufallswert und tauscht den Code gegen ihren Schlüssel.
 *
 * Getrennt wird unter Profil → Widgets.
 */

import { MANAGER_SCOPE } from './appScopes.ts'

/** Wo die APK liegt (apps/web/public/downloads/). */
export const WIDGET_APK = `${MANAGER_SCOPE}downloads/manager-widget.apk`

/** Das Paket der App – nur sie bekommt den Code. */
export const WIDGET_PAKET = 'app.alae.manager'

/** Der Name der Abfrage, mit der die App ums Verbinden bittet. */
export const VERBINDEN_PARAMETER = 'widget-verbinden'

/** Die Widget-App gibt es nur für Android. */
export function istAndroid(userAgent: string): boolean {
  return /\bAndroid\b/i.test(userAgent)
}

/**
 * Der Zufallswert der App aus der Adresse – oder null. Nur, was die App
 * erzeugt (Base64url, 32 Zeichen); alles andere gehört nicht hierher und
 * landet so auch nie in einer intent-Adresse.
 */
export function verbindenAnfrage(search: string): string | null {
  const wert = new URLSearchParams(search).get(VERBINDEN_PARAMETER)
  return wert && /^[A-Za-z0-9_-]{16,128}$/.test(wert) ? wert : null
}

/** Die Adresse ohne die Anfrage – damit sie nach dem Verbinden nicht wiederkommt. */
export function ohneAnfrage(search: string): string {
  const params = new URLSearchParams(search)
  params.delete(VERBINDEN_PARAMETER)
  const rest = params.toString()
  return rest ? `?${rest}` : ''
}

/**
 * Die Antwort an die App. `package=` sorgt dafür, dass Android sie keiner
 * anderen App gibt; fehlt die App, öffnet Chrome stattdessen die Rückfalladresse.
 */
export function verbindenIntent(code: string, state: string, rueckfall: string): string {
  const query = new URLSearchParams({ code, state }).toString()
  return (
    `intent://verbinden?${query}#Intent;scheme=manager-widget;package=${WIDGET_PAKET};` +
    `S.browser_fallback_url=${encodeURIComponent(rueckfall)};end`
  )
}
