import { useSyncExternalStore } from 'react'
import { registerSW } from 'virtual:pwa-register'

import { darfNeuLaden, type Lage } from './appUpdateRuhe'

/**
 * Meldet den Service Worker an und sagt Bescheid, wenn eine neue Fassung
 * bereitliegt.
 *
 * Das Problem, das dahintersteckt: Eine installierte PWA lädt ihr Programm aus
 * dem Zwischenspeicher des Service Workers. Kommt ein Deploy, merkt die offene
 * App davon nichts – sie läuft mit dem Programm weiter, das beim Start geladen
 * wurde. Selbst ein Neuladen im Browser half nicht zuverlässig, weil auch die
 * Seite selbst aus dem Zwischenspeicher kam. Auf dem Handy blieb nur: App
 * vollständig schliessen und neu öffnen.
 *
 * Deshalb hier zwei Dinge:
 *
 *  1. **Aktiv nachfragen.** Von sich aus prüft der Browser nur bei einer
 *     Navigation, ob es einen neuen Worker gibt. Eine App, die tagelang offen
 *     bleibt, erführe es nie. Also wird regelmässig gefragt – und immer dann,
 *     wenn die App wieder in den Vordergrund kommt.
 *  2. **Selbst tauschen, aber nicht mittendrin.** Liegt eine neue Fassung
 *     bereit, lädt die App sie von selbst – sobald kein Fenster offen ist,
 *     kein angefangener Text im Feld steht, nichts gespeichert wird und eine
 *     Weile niemand den Bildschirm berührt hat; im Hintergrund sofort. Bis
 *     dahin steht unten ein Hinweis, über den man auch gleich laden kann.
 *     Früher wartete die neue Fassung auf diesen Tipp – und blieb liegen,
 *     solange niemand ihn sah. Die Abwägung steht in `appUpdateRuhe.ts`.
 *
 * Der Zustand liegt bewusst neben React und nicht darin: Angemeldet wird genau
 * einmal je Sitzung, egal wie viele Komponenten zuschauen – und React führt
 * Effekte in der Entwicklung absichtlich doppelt aus.
 */

/** Wie oft nachgefragt wird, solange die App offen bleibt. */
const NACHFRAGE_INTERVALL_MS = 30 * 60 * 1000

/** Wie oft nachgeschaut wird, ob gerade Ruhe ist, solange eine neue Fassung wartet. */
const RUHE_PRUEFEN_MS = 1000

let bereit = false
let laeuft = false
let aktualisieren: ((neuLaden?: boolean) => Promise<void>) | null = null
let gestartet = false
let wartet = false
let letzteEingabe = Date.now()
let speichert: () => boolean = () => false

const zuhoerer = new Set<() => void>()

/**
 * Meldet den Worker an. Mehrfache Aufrufe sind harmlos – der zweite tut nichts.
 *
 * `speichert` sagt, ob gerade etwas zum Server unterwegs ist – solange lädt
 * die App nicht neu.
 */
export function startAppUpdate(optionen: { speichert?: () => boolean } = {}): void {
  if (gestartet || typeof window === 'undefined') return
  gestartet = true
  if (optionen.speichert) speichert = optionen.speichert

  // Jede Berührung, Taste oder Bewegung schiebt das Neuladen hinaus.
  const merken = (): void => {
    letzteEingabe = Date.now()
  }
  for (const art of ['pointerdown', 'keydown', 'wheel', 'touchmove', 'scroll'] as const) {
    window.addEventListener(art, merken, { capture: true, passive: true })
  }

  aktualisieren = registerSW({
    immediate: true,

    onNeedRefresh() {
      bereit = true
      melden()
      neuLadenSobaldRuhig()
    },

    onRegisteredSW(_url, registration) {
      if (!registration) return

      // Beim Anmelden liegt manchmal schon ein wartender Worker vor – etwa,
      // wenn die App im Hintergrund lag, während der Browser ihn geholt hat.
      if (registration.waiting) {
        bereit = true
        melden()
        neuLadenSobaldRuhig()
      }

      const nachfragen = (): void => {
        // Ohne Verbindung wirft update(); das ist keine Meldung wert.
        void registration.update().catch(() => undefined)
      }

      window.setInterval(nachfragen, NACHFRAGE_INTERVALL_MS)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') nachfragen()
      })
    },
  })
}

/** Was gerade auf dem Bildschirm los ist – für `darfNeuLaden`. */
function lageJetzt(): Lage {
  const aktiv = document.activeElement
  let eingabeInArbeit = false
  if (aktiv instanceof HTMLInputElement || aktiv instanceof HTMLTextAreaElement) {
    // Ein leeres Feld mit Cursor – etwa nach dem Hinzufügen im Einkauf –
    // verliert nichts. Nur angefangener Text hält das Neuladen auf.
    eingabeInArbeit = aktiv.value.trim() !== ''
  } else if (aktiv instanceof HTMLElement && aktiv.isContentEditable) {
    eingabeInArbeit = (aktiv.textContent ?? '').trim() !== ''
  }
  return {
    sichtbar: document.visibilityState === 'visible',
    fensterOffen: document.querySelector('[role="dialog"], dialog[open]') !== null,
    vollbildOffen: document.documentElement.hasAttribute('data-flaeche'),
    eingabeInArbeit,
    speichert: speichert(),
    seitLetzterEingabeMs: Date.now() - letzteEingabe,
  }
}

/**
 * Lädt die wartende Fassung, sobald `darfNeuLaden` es erlaubt.
 *
 * Geschaut wird jede Sekunde und sofort, wenn die App in den Hintergrund geht
 * oder zurückkommt. Im Hintergrund bremst der Browser den Takt – dort genügt
 * das Ereignis beim Wechsel.
 */
function neuLadenSobaldRuhig(): void {
  if (wartet) return
  wartet = true

  let takt: number | undefined
  const pruefen = (): void => {
    if (laeuft || !bereit) return
    if (!darfNeuLaden(lageJetzt())) return
    window.clearInterval(takt)
    document.removeEventListener('visibilitychange', pruefen)
    void appAktualisieren()
  }

  takt = window.setInterval(pruefen, RUHE_PRUEFEN_MS)
  document.addEventListener('visibilitychange', pruefen)
  pruefen()
}

/** Zustand des Hinweises am unteren Rand. */
export interface UpdateZustand {
  /** Ob eine neue Fassung bereitliegt. */
  bereit: boolean
  /** Ob gerade gewechselt wird – der Knopf zeigt dann, dass etwas passiert. */
  laeuft: boolean
}

let zustand: UpdateZustand = { bereit: false, laeuft: false }

function melden(): void {
  // Ein neues Objekt je Änderung: useSyncExternalStore vergleicht mit === und
  // zeichnete sonst nie neu.
  zustand = { bereit, laeuft }
  for (const zuhoerer_ of zuhoerer) zuhoerer_()
}

export function useUpdateZustand(): UpdateZustand {
  return useSyncExternalStore(
    (onStoreChange) => {
      zuhoerer.add(onStoreChange)
      return () => zuhoerer.delete(onStoreChange)
    },
    () => zustand,
    () => LEER,
  )
}

const LEER: UpdateZustand = { bereit: false, laeuft: false }

/**
 * Übernimmt die neue Fassung.
 *
 * Das Neuladen macht diese Stelle selbst, statt es `registerSW` zu überlassen:
 * Dessen eingebaute Fassung hängt an einem Merkmal von workbox, das nur gesetzt
 * ist, wenn die Seite beim Anmelden schon von einem Worker bedient wurde. Beim
 * allerersten Besuch trifft das nicht zu – der Knopf hätte dort nichts getan.
 * `controllerchange` dagegen sagt genau das, worauf es ankommt: Der neue Worker
 * hat übernommen.
 */
export async function appAktualisieren(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return

  laeuft = true
  melden()

  navigator.serviceWorker.addEventListener(
    'controllerchange',
    () => window.location.reload(),
    { once: true },
  )

  const registration = await navigator.serviceWorker.getRegistration()
  if (registration?.waiting) {
    await aktualisieren?.(true)
    return
  }

  // Wartet keiner mehr, hat der Tausch schon stattgefunden – dann genügt es,
  // die Seite neu zu laden.
  window.location.reload()
}
