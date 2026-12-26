import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'

import { AppShell } from './components/AppShell'
import { MANAGER_BASENAME } from './lib/appScopes'
import { dokumentAusPfad } from './lib/dokumentLink'
import { useSession } from './lib/session'
import { SHARE_LANDING_ROUTE, SHARE_TARGET_ROUTE } from './lib/shareConstants'
import { BackendUnreachable } from './screens/BackendUnreachable'
import { Dashboard } from './screens/Dashboard'
import { DocumentDetail } from './screens/DocumentDetail'
import { Documents } from './screens/Documents'
import { Finance } from './screens/Finance'
import { Haus } from './screens/Haus'
import { Ki } from './screens/Ki'
import { Login } from './screens/Login'
import { Notes } from './screens/Notes'
import { Putzhilfe } from './screens/Putzhilfe'
import { PutzhilfeDruck } from './screens/PutzhilfeDruck'
import { Setup } from './screens/Setup'
import { Share } from './screens/Share'
import { ShareMissed } from './screens/ShareMissed'
import { Shopping } from './screens/Shopping'

export function App() {
  const { user, isLoading, needsSetup, connectionError, retry } = useSession()

  if (isLoading) return <SplashScreen />
  // Vor der Anmeldung prüfen: Ohne Backend ist jede Eingabe zwecklos, und
  // die Anmeldemaske würde den Fehler dem Passwort zuschieben. Steht dagegen
  // der Stand vom letzten Mal bereit, arbeitet die App damit weiter – ohne
  // Netz startet sie so, statt auf den Server zu warten.
  if (connectionError && !user) return <BackendUnreachable onRetry={retry} />
  if (!user) {
    if (needsSetup) return <Setup />
    // Ein geteilter Link auf ein Dokument: Die Adresse bleibt während der
    // Anmeldung stehen, und danach öffnet der Router genau diese Seite. Hier
    // steht nur, worauf man sich gerade anmeldet.
    const geteilt = dokumentAusPfad(window.location.pathname) !== null
    return <Login hinweis={geteilt ? 'Melde dich an – danach öffnet sich das geteilte Dokument.' : undefined} />
  }

  return (
    // basename: Die App liegt unter /app, und alle Adressen darin sollen ohne
    // dieses Präfix geschrieben werden können.
    <BrowserRouter basename={MANAGER_BASENAME}>
      <Routes>
        {/* Ausserhalb der Hülle: Gedruckt wird nur das Blatt, ohne Kopf- und
            Navigationsleiste. */}
        <Route path="putzhilfe/druck" element={<PutzhilfeDruck />} />
        <Route element={<AppShell user={user} />}>
          <Route index element={<Dashboard user={user} />} />
          <Route path="dokumente" element={<Documents />} />
          <Route path="dokumente/:id" element={<DocumentDetail />} />
          <Route path="einkauf" element={<Shopping />} />
          <Route path="notizen" element={<Notes />} />
          <Route path="finanzen" element={<Finance />} />
          <Route path="haus" element={<Haus />} />
          <Route path="putzhilfe" element={<Putzhilfe />} />
          <Route path="ki" element={<Ki user={user} bereich="manager" />} />
          {/* Wo das Android-Teilen-Menü landet. Die Adresse steht in
              shareConstants, weil der Service Worker hierher weiterleitet –
              zwei Schreibweisen liessen das Teilen ins Leere laufen. */}
          <Route path={SHARE_LANDING_ROUTE} element={<Share app="manager" />} />
          {/* Das Teilen-Ziel als gewöhnliche Seite heisst: Das Geteilte kam
              nicht an. Statt wortlos auf der Startseite zu landen, steht dort,
              was zu tun ist. */}
          <Route path={SHARE_TARGET_ROUTE} element={<ShareMissed app="manager" />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}

function SplashScreen() {
  return (
    <div className="grid min-h-dvh place-items-center">
      <div className="grid size-16 animate-pulse place-items-center rounded-2xl bg-brand-800 text-3xl font-bold text-white">
        M
      </div>
    </div>
  )
}
