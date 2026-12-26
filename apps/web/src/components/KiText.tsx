import { Fragment, useMemo } from 'react'

import { liesText, type Block, type Zeile } from '../lib/kiText'

/** Eine Antwort des KI Assistenten, mit Absätzen, Listen und Tabellen. */
export function KiText({ text }: { text: string }) {
  const bloecke = useMemo(() => liesText(text), [text])
  return (
    <div className="space-y-2.5 text-[15px] leading-relaxed [overflow-wrap:anywhere]">
      {bloecke.map((block, nr) => (
        <Baustein key={nr} block={block} />
      ))}
    </div>
  )
}

function Baustein({ block }: { block: Block }) {
  if (block.art === 'titel') {
    return (
      <h3 className="pt-1 font-semibold">
        <Inhalt zeile={block.text} />
      </h3>
    )
  }

  if (block.art === 'absatz') {
    return (
      <p>
        {block.zeilen.map((zeile, nr) => (
          <Fragment key={nr}>
            {nr > 0 ? <br /> : null}
            <Inhalt zeile={zeile} />
          </Fragment>
        ))}
      </p>
    )
  }

  if (block.art === 'liste') {
    const Liste = block.nummeriert ? 'ol' : 'ul'
    return (
      <Liste
        start={block.nummeriert && block.beginn > 1 ? block.beginn : undefined}
        className={`space-y-1 pl-5 marker:text-slate-400 ${block.nummeriert ? 'list-decimal' : 'list-disc'}`}
      >
        {block.punkte.map((punkt, nr) => (
          <li key={nr}>
            <Inhalt zeile={punkt.text} />
            {punkt.unter.length > 0 ? (
              <ul className="mt-1 list-[circle] space-y-1 pl-5 marker:text-slate-400">
                {punkt.unter.map((unterpunkt, unterNr) => (
                  <li key={unterNr}>
                    <Inhalt zeile={unterpunkt} />
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </Liste>
    )
  }

  const spalte = (nr: number): string =>
    `px-2 py-1.5 first:pl-0 last:pr-0 ${block.rechts[nr] ? 'whitespace-nowrap text-right tabular-nums' : 'text-left'}`
  return (
    // Eine breite Tabelle schiebt sich im eigenen Rahmen, nicht die ganze Seite.
    <div className="overflow-x-auto">
      <table className="w-full text-sm [overflow-wrap:normal]">
        <thead className="border-b border-slate-300 text-slate-500 dark:border-slate-700 dark:text-slate-400">
          <tr>
            {block.kopf.map((zelle, nr) => (
              <th key={nr} scope="col" className={`${spalte(nr)} font-medium`}>
                <Inhalt zeile={zelle} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {block.zeilen.map((zeile, zeilenNr) => (
            <tr key={zeilenNr}>
              {zeile.map((zelle, nr) => (
                <td key={nr} className={`${spalte(nr)} align-top`}>
                  <Inhalt zeile={zelle} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Inhalt({ zeile }: { zeile: Zeile }) {
  return zeile.map(({ text, art }, nr) => {
    if (art === 'fett') return <strong key={nr}>{text}</strong>
    if (art === 'kursiv') return <em key={nr}>{text}</em>
    if (art === 'code') {
      return (
        <code key={nr} className="rounded bg-slate-100 px-1 py-0.5 text-[0.9em] dark:bg-slate-800">
          {text}
        </code>
      )
    }
    return <Fragment key={nr}>{text}</Fragment>
  })
}
