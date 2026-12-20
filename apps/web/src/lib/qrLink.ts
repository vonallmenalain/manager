/**
 * Aus dem Inhalt eines QR-Codes einen Link machen – oder bewusst keinen.
 *
 * Ein QR-Code kann alles Mögliche tragen: eine Webadresse, eine Visitenkarte,
 * WLAN-Zugangsdaten, auf jeder Schweizer Rechnung die Zahlungsangaben der
 * QR-Rechnung. Zum Antippen taugt davon nur die Webadresse, und nur sie wird
 * hier zum Link. Andere Schemata – `javascript:`, `intent:`, `tel:` – kommen
 * nicht durch: Was ein fremder Brief in einem Code mitbringt, soll mit einem
 * Tipp nichts anderes tun können, als eine Seite im Browser zu öffnen.
 */

import type { QrFund } from '@manager/shared'

/** Ein QR-Code, der auf eine Webseite führt – und wo er steht. */
export interface QrLink {
  seite: number
  link: string
  lage: QrFund['lage']
}

/**
 * Die Codes eines Dokuments, die zu einer Webseite führen – in der Reihenfolge
 * der Seiten. `null` (noch nicht nachgesehen) heisst hier dasselbe wie keiner.
 */
export function qrLinks(funde: QrFund[] | null | undefined): QrLink[] {
  const links: QrLink[] = []
  for (const fund of funde ?? []) {
    const link = qrLink(fund.text)
    if (link) links.push({ seite: fund.seite, link, lage: fund.lage })
  }
  return links.sort((a, b) => a.seite - b.seite)
}

/**
 * Jeder Link einmal. Derselbe Code steht oft auf jeder Seite eines Briefes –
 * in der Liste darunter genügt er einmal, auf jeder Seite bleibt er antippbar.
 */
export function ohneDoppelte(links: QrLink[]): QrLink[] {
  const gesehen = new Set<string>()
  return links.filter((eintrag) => {
    if (gesehen.has(eintrag.link)) return false
    gesehen.add(eintrag.link)
    return true
  })
}

/** Der Link, den der Code trägt, oder `null`, wenn er keiner ist. */
export function qrLink(inhalt: string): string | null {
  let text = inhalt.trim()
  // So schreiben manche Generatoren die Adresse (MECARD, „URLTO:" von zxing).
  text = text.replace(/^(?:URL|URLTO):/i, '').trim()
  if (!text || /\s/.test(text)) return null

  // „www.example.ch/umfrage" ohne Schema: Das meint eine Webseite.
  if (/^www\.[^/]+\.[a-z]{2,}(?:[/?#]|$)/i.test(text)) text = `https://${text}`

  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null
  return url.href
}

/**
 * Wie der Link in der App dasteht: ohne `https://` und `www.`, damit man auf
 * einen Blick sieht, wohin er führt – die Adresse selbst, nicht ein Text, den
 * der Absender dazu geschrieben hat.
 */
export function linkAnzeige(link: string): string {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return link
  }
  const host = url.hostname.replace(/^www\./, '')
  const rest = `${url.pathname === '/' ? '' : url.pathname}${url.search}${url.hash}`
  return `${host}${rest}`
}
