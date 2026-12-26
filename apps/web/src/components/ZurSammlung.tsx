import { Link } from 'react-router-dom'

/** Zurück zur Liste der DocBase. Sie hat keine Navigationsleiste, die das übernähme. */
export function ZurSammlung() {
  return (
    <Link
      to="/"
      className="-ml-1 flex w-fit items-center gap-1 text-sm font-medium text-slate-500 dark:text-slate-400"
    >
      <svg className="size-4" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="m14 6-6 6 6 6"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      Sammlung
    </Link>
  )
}
