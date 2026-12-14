import { abschnitte, type DokBlock, type Dokument, type DokZeile } from '@manager/shared'

/**
 * Ein Dokument als Blatt im Browser – dasselbe, das der Server als PDF
 * ablegt (siehe dokument.ts im Shared-Paket). Auf dem Bildschirm ein weisses
 * A4-Blatt, beim Drucken nur noch das Blatt.
 *
 * Bewusst immer schwarz auf weiss, auch im dunklen Modus: Es ist ein
 * Schriftstück, und so sieht es auch auf Papier aus.
 *
 * Jeder Abschnitt – Überschrift samt Text, beim Vertrag der letzte samt den
 * Unterschriften – hält beim Drucken zusammen: Die Seite bricht zwischen zwei
 * Abschnitten um. Nur einer, der allein länger als eine Seite ist, wird
 * geteilt. Den Seitenrand und die Seitenzahl setzt index.css.
 */
export function DokumentAnsicht({ dokument }: { dokument: Dokument }) {
  return (
    <article
      lang="de-CH"
      className="mx-auto w-full max-w-[210mm] bg-white px-6 py-8 text-[13px] leading-[1.4] text-slate-900 shadow-sm
        sm:px-[18mm] sm:py-[16mm] print:max-w-none print:p-0 print:text-[10pt] print:shadow-none"
    >
      {abschnitte(dokument.bloecke).map((bloecke, index) =>
        bloecke.length > 1 ? (
          <section key={index} className="[break-inside:avoid]">
            {bloecke.map((block, i) => (
              <Block key={i} block={block} />
            ))}
          </section>
        ) : (
          bloecke.map((block) => <Block key={index} block={block} />)
        ),
      )}
      {dokument.fuss ? (
        <p className="mt-10 border-t border-slate-200 pt-2 text-[11px] text-slate-500 print:text-[8pt]">
          {dokument.fuss}
        </p>
      ) : null}
    </article>
  )
}

function Block({ block }: { block: DokBlock }) {
  switch (block.typ) {
    case 'kopf':
      return (
        <div className="mb-8 grid grid-cols-[56%_44%] gap-y-1">
          <Adresse zeilen={block.links} />
          <Adresse zeilen={block.rechts} />
        </div>
      )
    case 'titel':
      return (
        <header className="mb-4">
          <h1 className="text-[22px] font-bold leading-tight print:text-[17pt]">{block.text}</h1>
          {block.unter ? <p className="mt-0.5 text-slate-500">{block.unter}</p> : null}
        </header>
      )
    case 'ueberschrift':
      return (
        <h2 className="mb-1.5 mt-5 text-[15px] font-bold [break-after:avoid] print:text-[11.5pt]">
          {block.text}
        </h2>
      )
    case 'absatz':
      return (
        <p
          className={`mb-2 whitespace-pre-line ${
            block.stil === 'klein'
              ? 'text-[11px] text-slate-500 print:text-[8.5pt]'
              : block.stil === 'stark'
                ? 'font-bold'
                : ''
          }`}
        >
          {block.text}
        </p>
      )
    case 'tabelle':
      return <Tabelle block={block} />
    case 'unterschriften':
      return (
        <div className="mt-8 [break-inside:avoid]">
          <p className="flex items-end gap-2">
            <span>{block.ortDatum}</span>
            <span className="mb-1 inline-block w-48 border-b border-slate-400" />
          </p>
          <div className="mt-14 grid grid-cols-2 gap-8">
            {block.felder.map((feld) => (
              <p key={feld} className="border-t border-slate-400 pt-1 text-[11px] text-slate-500 print:text-[8.5pt]">
                {feld}
              </p>
            ))}
          </div>
        </div>
      )
  }
}

function Adresse({ zeilen }: { zeilen: string[] }) {
  return (
    <p>
      {zeilen.map((zeile, i) => (
        <span key={i} className={`block ${i === 0 ? 'font-bold' : ''}`}>
          {zeile}
        </span>
      ))}
    </p>
  )
}

function Tabelle({ block }: { block: Extract<DokBlock, { typ: 'tabelle' }> }) {
  const total = block.spalten.reduce((summe, spalte) => summe + spalte.anteil, 0)
  const mitKopf = !block.ohneKopf && block.spalten.some((spalte) => spalte.text)
  return (
    <table className="mb-3 w-full border-collapse tabular-nums">
      <colgroup>
        {block.spalten.map((spalte, i) => (
          <col key={i} style={{ width: `${(spalte.anteil / total) * 100}%` }} />
        ))}
      </colgroup>
      {mitKopf ? (
        <thead>
          <tr className="border-b border-slate-300">
            {block.spalten.map((spalte, i) => (
              <th
                key={i}
                className={`pb-1 pr-2 text-[11px] font-bold text-slate-500 last:pr-0 print:text-[8.5pt] ${
                  spalte.rechts ? 'text-right' : 'text-left'
                }`}
              >
                {spalte.text}
              </th>
            ))}
          </tr>
        </thead>
      ) : null}
      <tbody>
        {block.zeilen.map((zeile, i) => (
          <TabellenZeile key={i} zeile={zeile} rechts={block.spalten.map((spalte) => Boolean(spalte.rechts))} />
        ))}
      </tbody>
    </table>
  )
}

function TabellenZeile({ zeile, rechts }: { zeile: DokZeile; rechts: boolean[] }) {
  return (
    <tr
      className={`align-top [break-inside:avoid] ${zeile.linie ? 'border-t border-slate-300' : ''} ${
        zeile.stil === 'stark' ? 'font-bold' : zeile.stil === 'gedaempft' ? 'text-slate-500' : ''
      }`}
    >
      {zeile.zellen.map((zelle, i) => (
        <td key={i} className={`py-0.5 pr-2 last:pr-0 ${rechts[i] ? 'text-right' : 'text-left'}`}>
          {zelle}
        </td>
      ))}
    </tr>
  )
}
