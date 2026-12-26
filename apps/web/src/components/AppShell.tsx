import type { PublicUser } from '@manager/shared'
import { NavLink, Outlet } from 'react-router-dom'

import { ConnectionBanner } from './ConnectionBanner'
import {
  BoltIcon,
  CartIcon,
  CoinIcon,
  DocumentIcon,
  HomeIcon,
  KiIcon,
  NoteIcon,
  SparkleIcon,
} from './icons'
import { ProfileMenu } from './ProfileMenu'
import { UpdateBanner } from './UpdateBanner'
import { WidgetVerbinden } from './WidgetSheet'

const TABS = [
  { to: '/', label: 'Start', Icon: HomeIcon, end: true },
  { to: '/dokumente', label: 'Dokumente', Icon: DocumentIcon, end: false },
  { to: '/einkauf', label: 'Einkauf', Icon: CartIcon, end: false },
  { to: '/notizen', label: 'Notizen', Icon: NoteIcon, end: false },
  { to: '/finanzen', label: 'Finanzen', Icon: CoinIcon, end: false },
  { to: '/haus', label: 'Haus', Icon: BoltIcon, end: false },
  { to: '/putzhilfe', label: 'Putzhilfe', Icon: SparkleIcon, end: false },
] as const

export function AppShell({ user }: { user: PublicUser }) {
  return (
    <div className="flex min-h-dvh flex-col">
      {/* z-20 und nicht z-10: Das Profilmenü klappt aus der Kopfzeile auf und
          kommt über deren Ebene nicht hinaus, egal was es selbst angibt. Auf
          z-10 heben sich im Inhalt die angehefteten Notizen und Verweise, und
          bei Gleichstand gewinnt, was später im Dokument steht – sie stünden
          mitten im offenen Menü. */}
      <header className="pt-safe sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-4 py-3">
          <ProfileMenu user={user} />
          {/* Oben statt in der Leiste unten: Dort ist kein Platz für einen
              achten Reiter, und von hier ist er auf jeder Seite einen Tipp
              entfernt – „setz noch Butter auf die Liste" fällt einem überall
              ein. */}
          <NavLink
            to="/ki"
            className={({ isActive }) =>
              `ml-auto flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition ${
                isActive
                  ? 'border-brand-800 bg-brand-800 text-white'
                  : 'border-slate-300 text-brand-800 dark:border-slate-700 dark:text-brand-200'
              }`
            }
          >
            <KiIcon className="!size-5" />
            KI Assistent
          </NavLink>
        </div>
        <ConnectionBanner />
      </header>

      {/* pb-24 hält den Inhalt über der Navigationsleiste frei. */}
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 pb-24 pt-4">
        <Outlet />
      </main>

      {/* data-navigationsleiste: Blendet die Leiste aus, solange eine
          bildschirmfüllende Fläche offen ist (siehe index.css). */}
      <nav
        data-navigationsleiste
        className="pb-safe fixed inset-x-0 bottom-0 z-10 border-t border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95"
      >
        <ul className="mx-auto flex w-full max-w-2xl">
          {TABS.map(({ to, label, Icon, end }) => (
            <li key={to} className="flex-1">
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) =>
                  // text-[10px] statt 11: Mit sieben Reitern bleibt auf einem
                  // schmalen Handy sonst kein Platz mehr für „Dokumente".
                  // Die Schrift rückt dafür enger zusammen (tracking-tighter).
                  `flex min-h-14 flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium tracking-tighter transition ${
                    isActive
                      ? 'text-brand-700 dark:text-brand-300'
                      : 'text-slate-500 dark:text-slate-400'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon className={isActive ? 'size-6' : 'size-6 opacity-80'} />
                    <span>{label}</span>
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <UpdateBanner />
      {/* Die Android-Widgets bitten ums Verbinden (?widget-verbinden=…). */}
      <WidgetVerbinden />
    </div>
  )
}
