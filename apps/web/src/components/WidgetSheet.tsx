import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { MANAGER_SCOPE } from '../lib/appScopes'
import { api, ApiRequestError, type WidgetGeraet } from '../lib/api'
import {
  istAndroid,
  ohneAnfrage,
  verbindenAnfrage,
  verbindenIntent,
  WIDGET_APK,
} from '../lib/widgetApp'
import { Button } from './Button'
import { DownloadIcon } from './icons'
import { Modal, ModalCloseButton } from './Modal'

const AUF_ANDROID = typeof navigator !== 'undefined' && istAndroid(navigator.userAgent)

/** Der Knopf zum Herunterladen der Widget-App – nur auf Android sinnvoll. */
export function WidgetApkLink({ className, onClick }: { className: string; onClick?: () => void }) {
  if (!AUF_ANDROID) return null
  return (
    <a role="menuitem" href={WIDGET_APK} download="manager-widget.apk" onClick={onClick} className={className}>
      <DownloadIcon className="size-4" />
      Widget-App installieren
    </a>
  )
}

/**
 * Profil → Widgets: was die Android-Widgets können, wie man sie bekommt, und
 * welche Telefone mit dem eigenen Konto verbunden sind (mit „Trennen").
 */
export function WidgetSheet({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const geraete = useQuery({ queryKey: ['widget-geraete'], queryFn: api.widgetGeraete })
  const trennen = useMutation({
    mutationFn: api.widgetGeraetTrennen,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['widget-geraete'] }),
  })

  return (
    <Modal
      onClose={onClose}
      label="Widgets"
      header={
        <>
          <span className="text-sm font-semibold">Widgets</span>
          <ModalCloseButton onClick={onClose} label="Fenster schliessen" />
        </>
      }
    >
      <p className="text-sm text-slate-600 dark:text-slate-300">
        Für den Startbildschirm von Android gibt es diese Widgets:
      </p>
      <ul className="mt-2 space-y-1 text-sm">
        <li>
          <strong>Einkaufsliste</strong> – die offenen Einträge, antippen zum Abhaken, + für Neues.
        </li>
        <li>
          <strong>Notizen</strong> – die zuletzt bearbeiteten oder ausgewählte Notizen.
        </li>
        <li>
          <strong>Neue Notiz</strong> – schreiben, ohne die App zu öffnen.
        </li>
        <li>
          <strong>KI Assistent</strong> – Frage oder Auftrag eintippen, diktieren oder mit einer Datei
          schicken.
        </li>
        <li>
          <strong>KI Assistent – Sprache</strong> – klein wie ein App-Symbol: antippen und sprechen.
        </li>
      </ul>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        Im Teilen-Menü anderer Apps steht danach «Manager KI Assistent»: Datei teilen und sagen, was damit
        geschehen soll.
      </p>

      <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-300">
        <li>Die Widget-App «Manager Widget» installieren.</li>
        <li>Die App öffnen und auf «Verbinden» tippen.</li>
        <li>Startbildschirm lange drücken → Widgets → Manager Widget.</li>
      </ol>

      {AUF_ANDROID ? (
        <a
          href={WIDGET_APK}
          download="manager-widget.apk"
          className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-800 px-5 py-3 text-base font-semibold text-white transition hover:bg-brand-700 active:bg-brand-900"
        >
          <DownloadIcon className="size-5" />
          Widget-App installieren
        </a>
      ) : (
        <p className="mt-4 rounded-xl bg-slate-100 px-3 py-2 text-sm text-slate-600 dark:bg-slate-900 dark:text-slate-300">
          Die Widget-App gibt es für Android. Öffne den Manager auf dem Telefon und tippe dort im Profil
          auf «Widget-App installieren».
        </p>
      )}

      <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
        <p className="text-sm font-medium">Verbundene Telefone</p>
        {geraete.isPending ? (
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Wird geladen …</p>
        ) : geraete.isError ? (
          <p className="mt-2 text-sm text-red-600 dark:text-red-400">{geraete.error.message}</p>
        ) : geraete.data.geraete.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Noch keines.</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
            {geraete.data.geraete.map((geraet) => (
              <GeraetZeile
                key={geraet.id}
                geraet={geraet}
                trennt={trennen.isPending && trennen.variables === geraet.id}
                onTrennen={() => trennen.mutate(geraet.id)}
              />
            ))}
          </ul>
        )}
        {trennen.error ? (
          <p className="mt-2 text-sm text-red-600 dark:text-red-400">{trennen.error.message}</p>
        ) : null}
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          Getrennte Widgets zeigen wieder «Verbinden» – sie kommen danach nicht mehr an Einkaufsliste und
          Notizen und nehmen keine Aufträge mehr an.
        </p>
      </div>
    </Modal>
  )
}

/** „15.12.2026" in der Zeit des Telefons – der Server speichert UTC. */
function datum(iso: string): string {
  const zeit = new Date(iso)
  return Number.isNaN(zeit.getTime()) ? iso : zeit.toLocaleDateString('de-CH')
}

function GeraetZeile({
  geraet,
  trennt,
  onTrennen,
}: {
  geraet: WidgetGeraet
  trennt: boolean
  onTrennen: () => void
}) {
  return (
    <li className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{geraet.name || 'Android-Telefon'}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          verbunden am {datum(geraet.createdAt)}
          {geraet.lastUsedAt ? ` · zuletzt ${datum(geraet.lastUsedAt)}` : ''}
        </p>
      </div>
      <button
        type="button"
        onClick={onTrennen}
        disabled={trennt}
        className="min-h-11 shrink-0 rounded-xl px-3 text-sm font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-60 dark:text-red-400 dark:hover:bg-red-950"
      >
        {trennt ? 'Trennt …' : 'Trennen'}
      </button>
    </li>
  )
}

/**
 * Die Widget-App bittet ums Verbinden: Sie hat den Manager mit
 * `?widget-verbinden=<Zufallswert>` geöffnet. Nach der Anmeldung steht hier die
 * Frage; „Verbinden" holt einen Einmal-Code und gibt ihn – zusammen mit dem
 * Zufallswert – per intent:// an die App zurück. Der Tipp auf den Knopf ist
 * nötig: Ohne ihn öffnet Chrome keine App.
 */
export function WidgetVerbinden() {
  const location = useLocation()
  const navigate = useNavigate()
  const state = verbindenAnfrage(location.search)
  const [gesendet, setGesendet] = useState(false)

  const kopplung = useMutation({
    mutationFn: api.widgetKopplung,
    onSuccess: ({ code }) => {
      if (!state) return
      setGesendet(true)
      const rueckfall = new URL(MANAGER_SCOPE, window.location.origin).toString()
      window.location.href = verbindenIntent(code, state, rueckfall)
    },
  })

  if (!state) return null

  function schliessen() {
    setGesendet(false)
    kopplung.reset()
    // Die Anfrage gilt nur einmal – ohne sie kommt die Frage nicht wieder.
    void navigate({ pathname: location.pathname, search: ohneAnfrage(location.search) }, { replace: true })
  }

  const fehler = kopplung.error instanceof ApiRequestError ? kopplung.error.message : kopplung.error?.message

  return (
    <Modal
      onClose={schliessen}
      label="Widgets verbinden"
      header={
        <>
          <span className="text-sm font-semibold">Widgets verbinden</span>
          <ModalCloseButton onClick={schliessen} label="Fenster schliessen" />
        </>
      }
    >
      {gesendet ? (
        <>
          <p className="text-sm">
            Die Widget-App übernimmt. Sie meldet gleich, ob das Verbinden geklappt hat.
          </p>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            Passiert nichts, ist die Widget-App wohl nicht installiert oder zu alt.
          </p>
          <Button className="mt-4" variant="secondary" onClick={schliessen}>
            Fertig
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm">
            Die App «Manager Widget» auf diesem Telefon möchte deine Einkaufsliste und deine Notizen
            anzeigen, Einträge abhaken, neue Notizen speichern und dem KI Assistenten Aufträge geben.
          </p>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            Sie bekommt nur darauf Zugriff – nicht auf Dokumente, Finanzen oder die übrigen Bereiche.
            Was der KI Assistent antwortet, steht nur hier im Manager. Trennen lässt sie sich jederzeit unter Profil → Widgets.
          </p>
          {fehler ? <p className="mt-3 text-sm text-red-600 dark:text-red-400">{fehler}</p> : null}
          <div className="mt-4 grid gap-2">
            <Button loading={kopplung.isPending} onClick={() => kopplung.mutate()}>
              Verbinden
            </Button>
            <Button variant="ghost" onClick={schliessen}>
              Abbrechen
            </Button>
          </div>
        </>
      )}
    </Modal>
  )
}
