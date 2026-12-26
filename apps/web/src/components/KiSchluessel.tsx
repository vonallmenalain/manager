import type { Bereich } from '@manager/shared'
import { type FormEvent, useState } from 'react'

import { ApiRequestError } from '../lib/api'
import { useKiSchluessel } from '../lib/ki'
import { Button } from './Button'
import { Field } from './Field'
import { Modal, ModalCloseButton } from './Modal'

/**
 * Der Zugang zum KI-Anbieter. Nur für den Verwalter.
 *
 * Eingetragen wird er in der App und nicht auf dem Server: So braucht es dafür
 * weder das NAS noch einen Neustart, und er steht in keiner Datei.
 */
export function KiSchluessel({
  bereich,
  hinterlegt,
  onClose,
}: {
  bereich: Bereich
  hinterlegt: boolean
  onClose: () => void
}) {
  const speichern = useKiSchluessel(bereich)
  const [schluessel, setSchluessel] = useState('')
  const [entfernen, setEntfernen] = useState(false)
  const fehler = speichern.error instanceof ApiRequestError ? speichern.error : null

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    speichern.mutate(schluessel.trim(), { onSuccess: onClose })
  }

  return (
    <Modal
      onClose={onClose}
      label="Zugang zur KI"
      header={
        <>
          <span className="text-sm font-semibold">Zugang zur KI</span>
          <ModalCloseButton onClick={onClose} label="Fenster schliessen" />
        </>
      }
    >
      <div className="space-y-4 text-sm leading-relaxed">
        <p>
          Der KI Assistent braucht ein eigenes Konto beim Anbieter Anthropic. Bezahlt wird nur, was
          er verbraucht. Im Claude-Abo Max ist ein monatliches Guthaben dafür inbegriffen.
        </p>
        <ol className="list-decimal space-y-1 pl-5 marker:text-slate-400">
          <li>
            Auf{' '}
            <a
              href="https://platform.claude.com"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-brand-700 underline dark:text-brand-300"
            >
              platform.claude.com
            </a>{' '}
            anmelden. Dort Guthaben aufladen oder das aus dem Abo auf claude.ai unter Abrechnung
            verknüpfen.
          </li>
          <li>Dort unter „API keys" einen Schlüssel erstellen und kopieren.</li>
          <li>Hier einfügen.</li>
        </ol>

        <form onSubmit={handleSubmit} className="space-y-3" noValidate>
          <Field
            label={hinterlegt ? 'Neuer Schlüssel' : 'Schlüssel'}
            type="password"
            value={schluessel}
            onChange={(event) => setSchluessel(event.target.value)}
            placeholder="sk-ant-…"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            error={fehler ? (fehler.fields.schluessel ?? fehler.message) : undefined}
            hint="Wird geprüft und verschlüsselt auf eurem Server gespeichert. Anzeigen lässt er sich danach nicht mehr."
          />
          <Button
            type="submit"
            disabled={!schluessel.trim()}
            loading={speichern.isPending && speichern.variables !== null}
          >
            Speichern
          </Button>
        </form>

        {hinterlegt ? (
          entfernen ? (
            <div className="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <p>Ohne Schlüssel ist der KI Assistent für alle im Haushalt abgeschaltet.</p>
              <Button
                variant="secondary"
                loading={speichern.isPending && speichern.variables === null}
                onClick={() => speichern.mutate(null, { onSuccess: onClose })}
              >
                Schlüssel entfernen
              </Button>
            </div>
          ) : (
            <button
              onClick={() => setEntfernen(true)}
              className="min-h-11 text-sm font-medium text-red-600 dark:text-red-400"
            >
              Schlüssel entfernen …
            </button>
          )
        ) : null}
      </div>
    </Modal>
  )
}
