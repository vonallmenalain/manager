/**
 * Das heutige Datum in der Zeitzone des Geräts – nicht in UTC. Kurz nach
 * Mitternacht wäre UTC noch gestern, und ein Einsatz landete am falschen Tag.
 */
export function heuteIso(): string {
  const jetzt = new Date()
  return `${jetzt.getFullYear()}-${String(jetzt.getMonth() + 1).padStart(2, '0')}-${String(jetzt.getDate()).padStart(2, '0')}`
}
