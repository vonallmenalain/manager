/**
 * Ein KI-Anbieter auf dem eigenen Rechner. Er spricht dasselbe Protokoll wie
 * der echte, denkt aber nicht: Er antwortet, was man ihm vorgibt, und merkt
 * sich, was er gefragt wurde.
 */
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export type Block =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }

export interface Antwort {
  /** Ein Fehler statt einer Antwort. */
  status?: number
  fehler?: string
  inhalt?: Block[]
  ende?: string
  /** Erst antworten, wenn das erfüllt ist. */
  warte?: Promise<unknown>
  /** Die Verbindung nach dem ersten Stück Text kappen. */
  reisstAb?: boolean
}

export interface Anfrage {
  pfad: string
  schluessel: string
  koerper: any
}

let laufendeNr = 0

export const sagt = (text: string): Antwort => ({ inhalt: [{ type: 'text', text }] })

export const ruft = (...aufrufe: [name: string, eingabe: unknown][]): Antwort => ({
  ende: 'tool_use',
  inhalt: [
    { type: 'thinking', thinking: '', signature: 'sig' },
    ...aufrufe.map(([name, input]) => ({
      type: 'tool_use' as const,
      id: `toolu_${++laufendeNr}`,
      name,
      input,
    })),
  ],
})

export interface Anbieter {
  adresse: string
  anfragen: Anfrage[]
  /** Was als Nächstes geantwortet wird, der Reihe nach. */
  plane: (...antworten: (Antwort | ((anfrage: Anfrage) => Antwort))[]) => void
  /** Entscheidet, wenn nichts mehr geplant ist. */
  sonst: (anfrage: Anfrage) => Antwort
  pdfTokens: number
  beende: () => Promise<void>
}

export async function starteAnbieter(port = 0): Promise<Anbieter> {
  const geplant: (Antwort | ((anfrage: Anfrage) => Antwort))[] = []

  const server = createServer((request, response) => {
    void (async () => {
      const stuecke: Buffer[] = []
      for await (const stueck of request) stuecke.push(stueck as Buffer)
      const anfrage: Anfrage = {
        pfad: (request.url ?? '').split('?')[0] ?? '',
        schluessel: (request.headers.authorization ?? '').replace(/^Bearer /, ''),
        koerper: JSON.parse(Buffer.concat(stuecke).toString() || '{}'),
      }
      anbieter.anfragen.push(anfrage)

      if (anfrage.pfad.endsWith('/count_tokens')) {
        return json(response, 200, { input_tokens: anbieter.pdfTokens })
      }
      const naechste = geplant.shift() ?? anbieter.sonst
      const antwort = typeof naechste === 'function' ? naechste(anfrage) : naechste
      await antwort.warte
      if (antwort.status) {
        return json(response, antwort.status, {
          type: 'error',
          error: { type: 'api_error', message: antwort.fehler ?? 'Fehler' },
        })
      }
      if (anfrage.koerper.stream) return stream(response, antwort)
      return json(response, 200, nachricht(antwort.inhalt ?? [], antwort.ende ?? 'end_turn'))
    })()
  })
  await new Promise<void>((fertig) => server.listen(port, '127.0.0.1', fertig))

  const anbieter: Anbieter = {
    adresse: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    anfragen: [],
    plane: (...antworten) => geplant.push(...antworten),
    sonst: () => sagt('OK'),
    pdfTokens: 2000,
    beende: () =>
      new Promise((fertig) => {
        server.closeAllConnections()
        server.close(() => fertig())
      }),
  }
  return anbieter
}

const VERBRAUCH = { input_tokens: 1000, output_tokens: 100 }

function nachricht(content: unknown[], stop_reason: string | null) {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-6',
    content,
    stop_reason,
    stop_sequence: null,
    usage: VERBRAUCH,
  }
}

function json(response: ServerResponse, status: number, inhalt: unknown): void {
  // Ohne diese Zeile versucht es das SDK bei 5xx von selbst nochmals.
  response.writeHead(status, { 'content-type': 'application/json', 'x-should-retry': 'false' })
  response.end(JSON.stringify(inhalt))
}

function stream(response: ServerResponse, antwort: Antwort): void {
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  const sende = (type: string, daten: object): boolean =>
    response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...daten })}\n\n`)

  sende('message_start', { message: nachricht([], null) })
  for (const [index, block] of (antwort.inhalt ?? []).entries()) {
    const leer =
      block.type === 'text'
        ? { ...block, text: '' }
        : block.type === 'tool_use'
          ? { ...block, input: {} }
          : block
    sende('content_block_start', { index, content_block: leer })
    if (block.type === 'text') {
      // In zwei Stücken, damit das Zusammensetzen mitgeprüft ist.
      const mitte = Math.ceil(block.text.length / 2)
      for (const text of [block.text.slice(0, mitte), block.text.slice(mitte)]) {
        if (text) sende('content_block_delta', { index, delta: { type: 'text_delta', text } })
        if (antwort.reisstAb) return void setImmediate(() => response.destroy())
      }
    }
    if (block.type === 'tool_use') {
      const partial_json = JSON.stringify(block.input)
      sende('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json } })
    }
    sende('content_block_stop', { index })
  }
  sende('message_delta', {
    delta: { stop_reason: antwort.ende ?? 'end_turn', stop_sequence: null },
    usage: VERBRAUCH,
  })
  sende('message_stop', {})
  response.end()
}
