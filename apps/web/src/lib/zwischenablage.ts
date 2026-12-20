/**
 * Legt Text in die Zwischenablage. `true`, wenn es geklappt hat.
 *
 * Zuerst über die Zwischenablage des Browsers. Die gibt es nur auf einer
 * sicheren Adresse und nur auf einen Tipp hin – darum muss der Aufruf direkt
 * aus dem Klick kommen. Verweigert sie sich, bleibt der alte Weg über ein
 * kurz eingeblendetes, markiertes Feld.
 */
export async function inZwischenablage(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Weiter mit dem alten Weg.
  }

  const feld = document.createElement('textarea')
  feld.value = text
  feld.setAttribute('readonly', '')
  // Ausserhalb des Blickfelds, aber nicht `display: none` – sonst lässt es
  // sich nicht markieren. Und ohne Sprung der Seite dorthin.
  feld.style.position = 'fixed'
  feld.style.top = '0'
  feld.style.left = '-9999px'
  document.body.append(feld)
  feld.select()
  let kopiert = false
  try {
    kopiert = document.execCommand('copy')
  } catch {
    kopiert = false
  }
  feld.remove()
  return kopiert
}
