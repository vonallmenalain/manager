/**
 * Verschlüsselt den Zugangsschlüssel zum Anbieter, bevor er in die Datenbank
 * geht.
 *
 * Der Schlüssel zum Verschlüsseln leitet sich aus dem Sitzungsgeheimnis ab und
 * steht damit nur in der Umgebung des Containers. Wer eine Sicherung der
 * Datenbank in die Hände bekommt, hat den Zugang zur KI noch nicht. Ändert
 * jemand das Sitzungsgeheimnis, lässt sich der Eintrag nicht mehr lesen – dann
 * gilt er als nicht vorhanden und wird neu eingegeben.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

const VERFAHREN = 'aes-256-gcm'

function ableiten(geheimnis: string): Buffer {
  return Buffer.from(hkdfSync('sha256', geheimnis, 'manager', 'ki-schluessel', 32))
}

export function verschluesseln(klartext: string, geheimnis: string): string {
  const iv = randomBytes(12)
  const chiffre = createCipheriv(VERFAHREN, ableiten(geheimnis), iv)
  const daten = Buffer.concat([chiffre.update(klartext, 'utf8'), chiffre.final()])
  return ['v1', iv, chiffre.getAuthTag(), daten]
    .map((teil) => (typeof teil === 'string' ? teil : teil.toString('base64url')))
    .join('.')
}

/** Der Klartext – oder null, wenn der Eintrag nicht zu diesem Geheimnis passt. */
export function entschluesseln(eintrag: string, geheimnis: string): string | null {
  const [version, iv, siegel, daten] = eintrag.split('.')
  if (version !== 'v1' || !iv || !siegel || !daten) return null
  try {
    const chiffre = createDecipheriv(VERFAHREN, ableiten(geheimnis), Buffer.from(iv, 'base64url'))
    chiffre.setAuthTag(Buffer.from(siegel, 'base64url'))
    return Buffer.concat([
      chiffre.update(Buffer.from(daten, 'base64url')),
      chiffre.final(),
    ]).toString('utf8')
  } catch {
    return null
  }
}
