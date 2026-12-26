/**
 * Bilder für den KI Assistenten aufbereiten.
 *
 * Abgelegt wird immer das Original. Die KI sieht daneben eine Fassung in der
 * Grösse, in der sie Bilder überhaupt anschaut: Grössere verkleinert der
 * Anbieter ohnehin, und ein Handyfoto von zwölf Megapixeln hin- und
 * herzuschicken dauerte nur. Umgerechnet wird hier, weil das Telefon es kann –
 * der Server hat bewusst keine Bildbibliothek.
 */
import { KI_BILDER_JE_DATEI } from '@manager/shared'

/** Die KI teilt ein Bild in Felder von 28 Pixeln und nimmt davon nur so viele. */
const FELD = 28
const MAX_KANTE = 2576
const MAX_FELDER = 4784
/** Breite, bei der die Schrift eines Handy-Screenshots gut lesbar bleibt. */
const LESBAR = 1200
/** Darüber wird stärker komprimiert – ein Foto mit viel Struktur. */
const GROSS_BYTES = 1_000_000

export interface Masse {
  breite: number
  hoehe: number
}

function passt({ breite, hoehe }: Masse): boolean {
  const quer = Math.ceil(breite / FELD)
  const hoch = Math.ceil(hoehe / FELD)
  return Math.max(quer, hoch) * FELD <= MAX_KANTE && quer * hoch <= MAX_FELDER
}

/** Die grösste Fassung im selben Seitenverhältnis, die die KI noch ganz anschaut. */
export function passeEin(masse: Masse): Masse {
  if (passt(masse)) return masse
  const mal = (faktor: number): Masse => ({
    breite: Math.max(1, Math.floor(masse.breite * faktor)),
    hoehe: Math.max(1, Math.floor(masse.hoehe * faktor)),
  })
  let klein = 0
  let gross = 1
  for (let i = 0; i < 24; i += 1) {
    const mitte = (klein + gross) / 2
    if (passt(mal(mitte))) klein = mitte
    else gross = mitte
  }
  return mal(klein)
}

export interface Ausschnitt {
  oben: number
  hoehe: number
  ziel: Masse
}

/**
 * Ein langer Scroll-Screenshot wäre am Stück unlesbar klein. Er wird in Stücke
 * geteilt, die sich etwas überlappen, damit keine Zeile zerschnitten ist.
 * `null`: Dafür bräuchte es zu viele Stücke.
 */
export function schneide({ breite, hoehe }: Masse): Ausschnitt[] | null {
  const ganz = passeEin({ breite, hoehe })
  const ziel = Math.min(breite, LESBAR)
  if (ganz.breite >= 0.7 * ziel) return [{ oben: 0, hoehe, ziel: ganz }]

  const stueck = Math.floor((MAX_KANTE * breite) / ziel)
  const schritt = Math.floor(stueck * 0.94)
  const anzahl = Math.ceil((hoehe - stueck) / schritt) + 1
  if (anzahl > KI_BILDER_JE_DATEI) return null
  return Array.from({ length: anzahl }, (_, nr) => ({
    oben: Math.min(nr * schritt, hoehe - stueck),
    hoehe: stueck,
    ziel: passeEin({ breite: ziel, hoehe: MAX_KANTE }),
  }))
}

/**
 * Die Fassungen eines Bildes für die KI. Leer, wenn der Browser es nicht öffnen
 * kann (HEIC auf Android etwa) oder es zu lang ist – ablegen lässt es sich
 * trotzdem, nur lesen kann es die KI dann nicht.
 */
export async function bilderFuerKi(datei: File): Promise<Blob[]> {
  if (!datei.type.startsWith('image/')) return []
  const adresse = URL.createObjectURL(datei)
  try {
    const bild = new Image()
    bild.src = adresse
    await bild.decode()
    const ausschnitte = schneide({ breite: bild.naturalWidth, hoehe: bild.naturalHeight }) ?? []
    const bilder: Blob[] = []
    // Eines nach dem anderen: Jede Zeichenfläche belegt mehrere Megabyte.
    for (const ausschnitt of ausschnitte) bilder.push(await zeichne(bild, ausschnitt))
    return bilder
  } catch {
    return []
  } finally {
    URL.revokeObjectURL(adresse)
  }
}

async function zeichne(bild: HTMLImageElement, { oben, hoehe, ziel }: Ausschnitt): Promise<Blob> {
  const flaeche = document.createElement('canvas')
  flaeche.width = ziel.breite
  flaeche.height = ziel.hoehe
  const stift = flaeche.getContext('2d')
  if (!stift) throw new Error('Keine Zeichenfläche')
  // Durchsichtiges würde in einem JPEG schwarz.
  stift.fillStyle = '#fff'
  stift.fillRect(0, 0, ziel.breite, ziel.hoehe)
  stift.imageSmoothingQuality = 'high'
  stift.drawImage(bild, 0, oben, bild.naturalWidth, hoehe, 0, 0, ziel.breite, ziel.hoehe)
  const blob = await alsJpeg(flaeche, 0.9)
  return blob.size > GROSS_BYTES ? alsJpeg(flaeche, 0.75) : blob
}

function alsJpeg(flaeche: HTMLCanvasElement, qualitaet: number): Promise<Blob> {
  return new Promise((fertig, gescheitert) => {
    flaeche.toBlob(
      (blob) => (blob ? fertig(blob) : gescheitert(new Error('Bild nicht umgewandelt'))),
      'image/jpeg',
      qualitaet,
    )
  })
}
