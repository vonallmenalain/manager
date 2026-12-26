import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'

import { beendeVorlesen, liesVor, sprechbar, vorleseStuecke, waehleStimme } from './vorlesen.ts'

describe('sprechbar', () => {
  const faelle: [geschrieben: string, gesagt: string][] = [
    ["Zusammen CHF 1'234.50.", 'Zusammen 1234 Franken 50.'],
    ['CHF 240.00 sind offen.', '240 Franken sind offen.'],
    ['CHF 50.– im Monat', '50 Franken im Monat'],
    ['nur CHF 0.85', 'nur 85 Rappen'],
    ['CHF -20.05', 'minus 20 Franken 5'],
    ['−CHF 1’000', 'minus 1000 Franken'],
    ['240.50 CHF', '240 Franken 50'],
    ['rund CHF 1.2 Mio.', 'rund CHF 1,2 Mio.'],
    ['fällig am 31.01.2027.', 'fällig am 31. Januar 2027.'],
    ['vom 01.03.–15.03.2026', 'vom 1. März bis 15. März 2026'],
    ['Der Zins ist 1.35 %', 'Der Zins ist 1,35 %'],
    ["1'240 kWh in 3–4 Wochen", '1240 kWh in 3 bis 4 Wochen'],
    ['um 14.30 Uhr', 'um 14.30 Uhr'],
    ['Erledigt ✅ 👍🏽', 'Erledigt'],
    ['Abschnitt 45.13.2020', 'Abschnitt 45.13.2020'],
  ]
  for (const [geschrieben, gesagt] of faelle) {
    it(geschrieben, () => assert.equal(sprechbar(geschrieben), gesagt))
  }
})

describe('vorleseStuecke', () => {
  it('liest Listen und Tabellen verständlich und ohne Zeichen der Formatierung', () => {
    const antwort = [
      '## Offen',
      'Das sind **zwei** Rechnungen:',
      '',
      '| Was | Fällig | Betrag |',
      '|---|---|---:|',
      '| Zahnarzt | 31.01.2027 | CHF 240.50 |',
      '| Garage | | CHF 1\'180.00 |',
      '',
      '1. *Zuerst* zahlen',
      '   - per `QR`',
      '2. Ablegen',
    ].join('\n')
    assert.deepEqual(vorleseStuecke(antwort), [
      'Offen',
      'Das sind zwei Rechnungen:',
      'Zahnarzt, Fällig: 31. Januar 2027, Betrag: 240 Franken 50',
      'Garage, Betrag: 1180 Franken',
      '1: Zuerst zahlen',
      'per QR',
      '2: Ablegen',
    ])
  })

  it('teilt Langes an Satzenden, aber nicht im Datum oder nach einer Abkürzung', () => {
    const satz = 'Die Police gilt bis am 31. Januar und deckt z.B. Wasserschäden und Glasbruch im Haus ab.'
    const stuecke = vorleseStuecke(`${satz} ${satz} ${satz}`)
    assert.deepEqual(stuecke, [`${satz} ${satz}`, satz])
  })

  it('verliert auch in einem endlosen Satz kein Wort', () => {
    const wort = Array.from({ length: 200 }, (_, nr) => `wort${nr}${nr % 60 === 59 ? ',' : ''}`).join(' ')
    const stuecke = vorleseStuecke(wort)
    assert.ok(stuecke.every((stueck) => stueck.length <= 180))
    assert.equal(stuecke.join(' '), wort)
  })

  it('schweigt, wo es nichts zu sagen gibt', () => {
    assert.deepEqual(vorleseStuecke('✅\n\n---\n'), [])
  })
})

describe('waehleStimme', () => {
  const stimme = (name: string, lang: string, localService = true, standard = false) => ({
    name,
    lang,
    localService,
    default: standard,
  })

  it('nimmt eine deutsche auf dem Gerät, sonst eine aus dem Netz', () => {
    const netz = stimme('Google Deutsch', 'de-DE', false)
    const geraet = stimme('Deutsch', 'de_DE')
    assert.equal(waehleStimme([stimme('Samantha', 'en-US', true, true), netz, geraet]), geraet)
    assert.equal(waehleStimme([netz]), netz)
    assert.equal(waehleStimme([stimme('Samantha', 'en-US')]), null)
  })

  it('bevorzugt die Standardstimme', () => {
    const anna = stimme('Anna', 'de-DE', true, true)
    assert.equal(waehleStimme([stimme('Eddy', 'de-DE'), anna, stimme('Flo', 'de-DE')]), anna)
  })
})

describe('liesVor', () => {
  class Satz {
    lang = ''
    voice: unknown = null
    onstart: (() => void) | null = null
    onend: (() => void) | null = null
    onerror: ((ereignis: { error: string }) => void) | null = null
    text: string
    constructor(text: string) {
      this.text = text
    }
  }
  /** Eine Sprachausgabe, die erst weiterspricht, wenn man es sagt. */
  const ausgabe = {
    schlange: [] as Satz[],
    abgebrochen: 0,
    get speaking() {
      return this.schlange.length > 0
    },
    pending: false,
    getVoices: () => [],
    speak(satz: Satz) {
      this.schlange.push(satz)
    },
    cancel() {
      this.abgebrochen += 1
      const offen = this.schlange.splice(0)
      // Wie im Browser: Abgebrochenes meldet sich als Fehler.
      for (const satz of offen) satz.onerror?.({ error: 'canceled' })
    },
    sprich() {
      const satz = this.schlange.shift()
      satz?.onstart?.()
      satz?.onend?.()
    },
  }
  const enden: string[] = []
  const beginne = (text: string, stummMs = 1000) =>
    liesVor(text, (meldung) => enden.push(meldung), {
      ausgabe: ausgabe as never,
      Aeusserung: Satz as never,
      stummMs,
    })

  beforeEach(() => {
    beendeVorlesen()
    ausgabe.schlange = []
    ausgabe.abgebrochen = 0
    enden.length = 0
  })

  it('spricht alles der Reihe nach und meldet danach das Ende', () => {
    beginne('Eins\n\nZwei')
    assert.deepEqual(ausgabe.schlange.map(({ text, lang }) => [text, lang]), [
      ['Eins', 'de-DE'],
      ['Zwei', 'de-DE'],
    ])
    ausgabe.sprich()
    assert.deepEqual(enden, [])
    ausgabe.sprich()
    assert.deepEqual(enden, [''])
  })

  it('hält an, ohne das als Fehler zu melden', () => {
    const halteAn = beginne('Eins\n\nZwei')
    ausgabe.schlange[0]?.onstart?.()
    halteAn()
    halteAn()
    assert.deepEqual(enden, [''])
    assert.equal(ausgabe.schlange.length, 0)
  })

  it('hört mit der einen auf, bevor es die andere beginnt', () => {
    const ersteHalteAn = beginne('Erste')
    beginne('Zweite')
    assert.deepEqual(enden, [''])
    assert.deepEqual(ausgabe.schlange.map(({ text }) => text), ['Zweite'])
    // Der Knopf der ersten Antwort darf die zweite nicht mehr anhalten.
    ersteHalteAn()
    assert.equal(ausgabe.schlange.length, 1)
  })

  it('sagt es, wenn das Gerät nicht sprechen kann', async () => {
    beginne('Eins')
    ausgabe.schlange[0]?.onerror?.({ error: 'synthesis-failed' })
    assert.match(enden[0] ?? '', /deutsche Stimme/)
    beginne('Zwei', 5)
    await new Promise((fertig) => setTimeout(fertig, 30))
    assert.match(enden[1] ?? '', /deutsche Stimme/)
  })
})
