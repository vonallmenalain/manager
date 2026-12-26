import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, beforeEach, describe, it } from 'node:test'

import Anthropic from '@anthropic-ai/sdk'
import type {
  Bereich,
  Category,
  KiAktion,
  KiAuftrag,
  KiEintrag,
  KiStand,
  KiZeile,
  ManagedDocument,
  Note,
  ShoppingItem,
} from '@manager/shared'

import { starteApp, type TestApp, type TestPerson } from '../testhilfe/app.ts'
import { ruft, sagt, starteAnbieter, type Anbieter, type Anfrage } from '../testhilfe/ki-anbieter.ts'

const SCHLUESSEL = 'sk-ant-api03-nur-ein-test-0123456789'

let t: TestApp
let ki: Anbieter

async function ruf<T>(
  person: TestPerson,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object,
): Promise<{ status: number; body: T }> {
  const antwort = await t.app.inject({
    method,
    url,
    cookies: person.cookies,
    ...(payload ? { payload } : {}),
  })
  return {
    status: antwort.statusCode,
    body: (antwort.body ? antwort.json() : null) as T,
  }
}

interface Ergebnis {
  zeilen: KiZeile[]
  eintrag: KiEintrag
  /** Die Karten in ihrem letzten Stand. */
  aktionen: KiAktion[]
}

async function frageRoh(
  person: TestPerson,
  frage: string,
  direkt = false,
  bereich?: Bereich,
): Promise<KiZeile[]> {
  const antwort = await t.app.inject({
    method: 'POST',
    url: '/api/ki/fragen',
    query: bereich ? { bereich } : {},
    cookies: person.cookies,
    payload: { frage, direkt },
  })
  assert.equal(antwort.statusCode, 200, antwort.body)
  return antwort.body
    .trim()
    .split('\n')
    .map((zeile) => JSON.parse(zeile) as KiZeile)
}

async function frage(
  person: TestPerson,
  text: string,
  direkt = false,
  bereich?: Bereich,
): Promise<Ergebnis> {
  const zeilen = await frageRoh(person, text, direkt, bereich)
  const letzte = zeilen.at(-1)
  assert.equal(letzte?.art, 'fertig', JSON.stringify(letzte))
  assert.ok(letzte?.art === 'fertig')
  const karten = new Map<string, KiAktion>()
  for (const zeile of zeilen) if (zeile.art === 'aktion') karten.set(zeile.aktion.id, zeile.aktion)
  return { zeilen, eintrag: letzte.eintrag, aktionen: [...karten.values()] }
}

const liste = async (): Promise<ShoppingItem[]> =>
  (await ruf<{ items: ShoppingItem[] }>(t.anna, 'GET', '/api/shopping')).body.items
const notizen = async (person = t.anna): Promise<Note[]> =>
  (await ruf<{ notes: Note[] }>(person, 'GET', '/api/notes')).body.notes
const dokumente = async (): Promise<ManagedDocument[]> =>
  (await ruf<{ documents: ManagedDocument[] }>(t.anna, 'GET', '/api/documents')).body.documents
const karte = (person: TestPerson, aktion: KiAktion, was: string) =>
  ruf<{ aktion: KiAktion; error?: { message: string } }>(
    person,
    'POST',
    `/api/ki/aktionen/${aktion.id}/${was}`,
  )

/** Was die KI zuletzt von den Werkzeugen zurückbekam. */
function ergebnisse(anfrage: Anfrage | undefined): { inhalt: Record<string, unknown>; fehler: boolean }[] {
  const content = anfrage?.koerper.messages.at(-1).content as {
    content: string
    is_error?: boolean
  }[]
  return content.map((block) => ({
    inhalt: JSON.parse(block.content) as Record<string, unknown>,
    fehler: block.is_error === true,
  }))
}

async function ladeHoch(
  person: TestPerson,
  name: string,
  typ: string,
  inhalt: Buffer | string,
  bilder: Buffer[] = [],
  bereich?: Bereich,
) {
  const formular = new FormData()
  formular.append('datei', new Blob([inhalt], { type: typ }), name)
  for (const bild of bilder) formular.append('bild', new Blob([bild], { type: 'image/jpeg' }), 'b.jpg')
  const antwort = await t.app.inject({
    method: 'POST',
    url: '/api/ki/dateien',
    query: bereich ? { bereich } : {},
    cookies: person.cookies,
    payload: formular,
  })
  return { status: antwort.statusCode, body: antwort.json() }
}

before(async () => {
  ki = await starteAnbieter()
  t = await starteApp({ KI_LIMIT_MONAT: '100' })
  const { setzeFabrik } = await import('./zugang.ts')
  setzeFabrik((apiKey) => new Anthropic({ apiKey, baseURL: ki.adresse, maxRetries: 0 }))
})

after(async () => {
  await t.beende()
  await ki.beende()
})

describe('Zugang', () => {
  it('ist ohne Schlüssel abgeschaltet', async () => {
    const { body } = await ruf<KiStand>(t.anna, 'GET', '/api/ki')
    assert.equal(body.aus?.grund, 'schluessel')
    const fehler = (await frageRoh(t.anna, 'Hallo')).at(-1)
    assert.ok(fehler?.art === 'fehler' && fehler.grund === 'aus' && fehler.eintrag === null)
  })

  it('verlangt eine Anmeldung', async () => {
    const antwort = await t.app.inject({ method: 'GET', url: '/api/ki' })
    assert.equal(antwort.statusCode, 401)
  })

  it('nimmt den Schlüssel nur vom Verwalter und nur, wenn er funktioniert', async () => {
    const pfad = '/api/ki/schluessel'
    assert.equal((await ruf(t.beat, 'PUT', pfad, { schluessel: SCHLUESSEL })).status, 403)
    assert.equal((await ruf(t.anna, 'PUT', pfad, { schluessel: 'irgendwas' })).status, 400)

    ki.plane({ status: 401, fehler: 'invalid x-api-key' })
    const abgelehnt = await ruf<{ error: { message: string } }>(t.anna, 'PUT', pfad, {
      schluessel: SCHLUESSEL,
    })
    assert.equal(abgelehnt.status, 400)
    assert.match(abgelehnt.body.error.message, /lehnt diesen Schlüssel ab/)

    const angenommen = await ruf<KiStand>(t.anna, 'PUT', pfad, { schluessel: SCHLUESSEL })
    assert.equal(angenommen.status, 200)
    assert.equal(angenommen.body.aus, null)
    assert.equal(ki.anfragen.at(-1)?.schluessel, SCHLUESSEL)
    assert.ok(!JSON.stringify(angenommen.body).includes(SCHLUESSEL))
  })

  it('legt ihn verschlüsselt ab', () => {
    const ordner = join(t.ordner, 'db')
    for (const datei of readdirSync(ordner)) {
      assert.ok(!readFileSync(join(ordner, datei)).includes(SCHLUESSEL), datei)
    }
  })
})

describe('Einkaufsliste', () => {
  const vier = {
    eintraege: [{ text: 'Milch 2 l' }, { text: 'Brot' }, { text: 'Eier 10 Stück' }, { text: 'Butter' }],
  }

  it('setzt vier Dinge direkt auf die Liste, ohne Bestätigung', async () => {
    ki.plane(ruft(['einkauf_hinzufuegen', vier]), sagt('Steht alles auf der Liste.'))
    const { eintrag, aktionen, zeilen } = await frage(t.anna, 'Setz mir diese 4 Dinge …', true)

    assert.deepEqual((await liste()).map((item) => item.text).sort(), [
      'Brot',
      'Butter',
      'Eier 10 Stück',
      'Milch 2 l',
    ])
    assert.equal(eintrag.antwort, 'Steht alles auf der Liste.')
    assert.equal(eintrag.fehler, null)
    assert.equal(aktionen.length, 1)
    assert.equal(aktionen[0]?.status, 'erledigt')
    assert.equal(aktionen[0]?.titel, '4 Einträge auf die Einkaufsliste')
    assert.equal(aktionen[0]?.rueckgaengig, true)
    assert.deepEqual(aktionen[0]?.betrifft, ['shopping'])
    assert.ok(zeilen.some((zeile) => zeile.art === 'text' && zeile.neu))
    assert.equal(ergebnisse(ki.anfragen.at(-1))[0]?.inhalt.status, 'ausgeführt')
  })

  it('meldet, was schon offen dasteht, statt es doppelt zu erfassen', async () => {
    ki.plane(
      ruft(['einkauf_hinzufuegen', { eintraege: [{ text: 'brot' }, { text: 'Käse' }] }]),
      sagt('Käse ist drauf, Brot stand schon da.'),
    )
    const { aktionen } = await frage(t.anna, 'Brot und Käse', true)
    assert.equal(aktionen[0]?.meldung, 'Stand schon auf der Liste: brot')
    assert.equal((await liste()).length, 5)
  })

  it('macht es auf Knopfdruck rückgängig', async () => {
    const { body } = await ruf<KiStand>(t.anna, 'GET', '/api/ki')
    const [vierer, kaese] = body.aktionen
    assert.ok(vierer && kaese)
    const danach = await karte(t.anna, vierer, 'rueckgaengig')
    assert.equal(danach.body.aktion.status, 'zurueckgenommen')
    assert.deepEqual((await liste()).map((item) => item.text), ['Käse'])
    // Ein zweites Mal geht nicht.
    assert.equal((await karte(t.anna, vierer, 'rueckgaengig')).status, 409)
  })

  it('legt ohne den Schalter nur einen Vorschlag an', async () => {
    ki.plane(ruft(['einkauf_hinzufuegen', vier]), sagt('Bitte bestätigen.'))
    const { aktionen } = await frage(t.anna, 'Setz mir diese 4 Dinge …', false)
    const [vorschlag] = aktionen
    assert.ok(vorschlag)
    assert.equal(vorschlag.status, 'offen')
    assert.equal((await liste()).length, 1)
    assert.match(String(ergebnisse(ki.anfragen.at(-1))[0]?.inhalt.status), /wartet auf die Bestätigung/)

    // Die andere Person kommt nicht an diese Karte.
    assert.equal((await karte(t.beat, vorschlag, 'bestaetigen')).status, 404)

    // Zweimal schnell geklickt: Es wird einmal erfasst.
    const beide = await Promise.all([
      karte(t.anna, vorschlag, 'bestaetigen'),
      karte(t.anna, vorschlag, 'bestaetigen'),
    ])
    assert.deepEqual(beide.map((antwort) => antwort.status).sort(), [200, 409])
    assert.equal((await liste()).length, 5)
  })

  it('erzählt der KI bei der nächsten Frage, was bestätigt wurde', async () => {
    ki.plane(sagt('Ja, ist erledigt.'))
    await frage(t.anna, 'Hat es geklappt?')
    const stand = ki.anfragen.at(-1)?.koerper.messages.at(-1).content[0].text as string
    assert.match(stand, /Stand der Aktionen: V3 ausgeführt/)
    assert.match(stand, /Direkt ausführen: aus/)
  })

  it('merkt sich die Abteilung der KI nicht gegen einen eigenen Entscheid', async () => {
    const { sections } = (
      await ruf<{ sections: { id: string; name: string }[] }>(t.anna, 'GET', '/api/shopping/sections')
    ).body
    const [eine, andere] = sections
    assert.ok(eine && andere)
    const { item } = (
      await ruf<{ item: ShoppingItem }>(t.anna, 'POST', '/api/shopping', { text: 'Tofu', sectionId: eine.id })
    ).body
    await ruf(t.anna, 'DELETE', `/api/shopping/${item.id}`)

    ki.plane(
      ruft(['einkauf_hinzufuegen', { eintraege: [{ text: 'Tofu', abteilung_id: andere.id }] }]),
      sagt('Ok'),
    )
    await frage(t.anna, 'Tofu', true)
    assert.equal((await liste()).find((eintrag) => eintrag.text === 'Tofu')?.sectionId, eine.id)
  })

  it('hakt ab und nimmt es nur zurück, wenn niemand dazwischenkam', async () => {
    const [erstes, zweites] = await liste()
    assert.ok(erstes && zweites)
    ki.plane(
      ruft(['einkauf_aendern', { eintraege: [{ id: erstes.id, erledigt: true }] }]),
      sagt('Abgehakt.'),
    )
    const { aktionen } = await frage(t.anna, 'Hak das ab', true)
    await ruf(t.beat, 'PATCH', `/api/shopping/${erstes.id}`, { text: 'Etwas anderes' })
    const antwort = await karte(t.anna, aktionen[0] as KiAktion, 'rueckgaengig')
    assert.equal(antwort.status, 409)
    assert.match(antwort.body.error?.message ?? '', /Inzwischen hat sich hier etwas geändert/)
  })
})

describe('Notizen', () => {
  it('erfasst eine Checkliste und eine formatierte Notiz', async () => {
    ki.plane(
      ruft(
        ['notiz_anlegen', { titel: 'Ferien', punkte: ['Pass', 'Badehose'] }],
        ['notiz_anlegen', { titel: 'Idee', text: 'Erster Satz\n- **wichtig** und\n- normal' }],
      ),
      sagt('Beides erfasst.'),
    )
    const { aktionen } = await frage(t.anna, 'Packliste …', true)
    assert.deepEqual(aktionen.map((aktion) => aktion.status), ['erledigt', 'erledigt'])

    const alle = await notizen()
    const packliste = alle.find((notiz) => notiz.title === 'Ferien')
    assert.equal(packliste?.kind, 'liste')
    assert.equal(packliste?.body, '[ ] Pass\n[ ] Badehose')
    const idee = alle.find((notiz) => notiz.title === 'Idee')
    assert.match(idee?.body ?? '', /wichtig und/)
    assert.ok(!idee?.body.includes('**'))
    assert.ok(idee?.bodyRich)
    // Privat, solange niemand etwas anderes sagt.
    assert.equal((await notizen(t.beat)).length, 0)
  })

  it('ergänzt eine Notiz, ohne ihre Formatierung zu verlieren, und nimmt es zurück', async () => {
    const vorher = (await notizen()).find((notiz) => notiz.title === 'Idee')
    assert.ok(vorher)
    ki.plane(ruft(['notiz_aendern', { id: vorher.id, anhaengen: 'Noch etwas' }]), sagt('Ergänzt.'))
    const { aktionen } = await frage(t.anna, 'Ergänze …', true)
    const danach = (await notizen()).find((notiz) => notiz.id === vorher.id)
    assert.ok(danach?.body.startsWith(vorher.body))
    assert.ok(danach?.body.endsWith('Noch etwas'))
    assert.match(danach?.bodyRich ?? '', /"b":true/)

    await karte(t.anna, aktionen[0] as KiAktion, 'rueckgaengig')
    const zurueck = (await notizen()).find((notiz) => notiz.id === vorher.id)
    assert.equal(zurueck?.body, vorher.body)
    assert.equal(zurueck?.bodyRich, vorher.bodyRich)
  })

  it('hakt Punkte einer Checkliste ab und sagt, welche es nicht gibt', async () => {
    const { id } = (await notizen()).find((notiz) => notiz.title === 'Ferien') as Note
    ki.plane(
      ruft(['notiz_aendern', { id, punkte: [{ text: 'Schnorchel', aktion: 'abhaken' }] }]),
      ruft(['notiz_aendern', { id, punkte: [{ text: 'pass', aktion: 'abhaken' }] }]),
      sagt('Pass ist abgehakt.'),
    )
    const { aktionen } = await frage(t.anna, 'Pass erledigt', true)
    assert.equal(aktionen.length, 1)
    assert.match(String(ergebnisse(ki.anfragen.at(-2))[0]?.inhalt.fehler), /Schnorchel/)
    assert.match((await notizen()).find((notiz) => notiz.id === id)?.body ?? '', /\[x\] Pass/)
  })

  it('zeigt der einen Person die private Notiz der anderen nicht', async () => {
    const { id } = (await notizen()).find((notiz) => notiz.title === 'Ferien') as Note
    ki.plane(ruft(['notizen_suchen', {}], ['notiz_lesen', { id }]), sagt('Keine.'))
    await frage(t.beat, 'Welche Notizen gibt es?')
    const [suche, gelesen] = ergebnisse(ki.anfragen.at(-1))
    assert.equal(suche?.inhalt.anzahl, 0)
    assert.equal(gelesen?.fehler, true)
  })
})

describe('Dokumente', () => {
  const beleg = 'Rechnung Zahnarzt\nTotal CHF 240.50\nzahlbar bis 31.01.2027'
  let hochgeladen: { id: string; nr: number }

  before(async () => {
    await ruf(t.anna, 'DELETE', '/api/ki/gespraech')
  })

  it('nimmt eine Datei entgegen und lehnt andere Arten ab', async () => {
    assert.equal((await ladeHoch(t.anna, 'boese.exe', 'application/x-msdownload', 'MZ')).status, 400)
    const { status, body } = await ladeHoch(t.anna, 'scan_0042.txt', 'text/plain', beleg)
    assert.equal(status, 201)
    hochgeladen = body.datei
    assert.equal(hochgeladen.nr, 1)
    const { body: stand } = await ruf<KiStand>(t.anna, 'GET', '/api/ki')
    assert.equal(stand.dateien.length, 1)
  })

  it('legt sie direkt ab, mit allem, was die KI abgelesen hat', async () => {
    const kategorien = (await ruf<{ categories: Category[] }>(t.anna, 'GET', '/api/categories')).body
      .categories
    const rechnungen = kategorien.find((kategorie) => kategorie.name === 'Rechnungen')
    ki.plane(
      ruft([
        'dokument_ablegen',
        {
          datei: 'D1',
          titel: 'Rechnung Zahnarzt',
          kategorie_id: rechnungen?.id,
          absender: 'Zahnarztpraxis',
          betrag_chf: 240.5,
          datum: '2026-12-20',
          faellig_am: '2027-01-31',
        },
      ]),
      sagt('Abgelegt unter Rechnungen.'),
    )
    // Ohne Text: Eine Datei allein heisst „ablegen".
    const { eintrag, aktionen } = await frage(t.anna, '', true)
    assert.equal(eintrag.frage, 'Bitte ablegen.')
    assert.deepEqual(eintrag.dateien, [{ nr: 1, name: 'scan_0042.txt' }])

    const inhalt = ki.anfragen.at(-2)?.koerper.messages.at(-1).content as { type: string }[]
    const dokument = inhalt.find((block) => block.type === 'document') as unknown as {
      source: { data: string }
    }
    assert.equal(dokument.source.data, beleg)

    const [abgelegt] = await dokumente()
    assert.equal(abgelegt?.title, 'Rechnung Zahnarzt')
    assert.equal(abgelegt?.vendor, 'Zahnarztpraxis')
    assert.equal(abgelegt?.amountCents, 24050)
    assert.equal(abgelegt?.docDate, '2026-12-20')
    assert.equal(abgelegt?.dueDate, '2027-01-31')
    assert.equal(abgelegt?.status, 'pendent')
    assert.equal(abgelegt?.categoryId, rechnungen?.id)
    assert.equal(aktionen[0]?.pfad, `/dokumente/${abgelegt?.id}`)

    const datei = await t.app.inject({
      method: 'GET',
      url: `/api/documents/${abgelegt?.id}/file`,
      cookies: t.anna.cookies,
    })
    assert.equal(datei.body, beleg)
  })

  it('legt dieselbe Datei nicht zweimal ab', async () => {
    await ladeHoch(t.anna, 'nochmals.txt', 'text/plain', beleg)
    ki.plane(ruft(['dokument_ablegen', { datei: 'D2' }]), sagt('Die liegt schon da.'))
    const { aktionen } = await frage(t.anna, 'Ablegen', true)
    assert.equal(aktionen.length, 0)
    assert.match(String(ergebnisse(ki.anfragen.at(-1))[0]?.inhalt.fehler), /liegt bereits als/)
    assert.equal((await dokumente()).length, 1)
  })

  it('legt nach dem Zurücknehmen in den Papierkorb', async () => {
    const { body } = await ruf<KiStand>(t.anna, 'GET', '/api/ki')
    await karte(t.anna, body.aktionen[0] as KiAktion, 'rueckgaengig')
    assert.equal((await dokumente()).length, 0)
  })

  it('legt in eine Kategorie ab, die ein anderer Vorschlag erst anlegt', async () => {
    ki.plane(
      ruft(['kategorie_speichern', { name: 'Zahnarzt' }]),
      ruft(['dokument_ablegen', { datei: 'D1', titel: 'Zahnrechnung', kategorie_id: 'V2' }]),
      sagt('Zwei Vorschläge.'),
    )
    const { aktionen } = await frage(t.anna, 'Neue Kategorie Zahnarzt und dort ablegen', false)
    const [kategorie, dokument] = aktionen
    assert.ok(kategorie && dokument)
    assert.equal(kategorie.nr, 2)
    assert.ok(dokument.zeilen.some((zeile) => zeile.wert === 'Zahnarzt (neu, V2)'))

    const zuFrueh = await karte(t.anna, dokument, 'bestaetigen')
    assert.equal(zuFrueh.status, 409)
    assert.match(zuFrueh.body.error?.message ?? '', /Zuerst V2 bestätigen/)

    assert.equal((await karte(t.anna, kategorie, 'bestaetigen')).status, 200)
    assert.equal((await karte(t.anna, dokument, 'bestaetigen')).status, 200)
    const [abgelegt] = await dokumente()
    const kategorien = (await ruf<{ categories: Category[] }>(t.anna, 'GET', '/api/categories')).body
    assert.equal(
      kategorien.categories.find((eintrag) => eintrag.id === abgelegt?.categoryId)?.name,
      'Zahnarzt',
    )
  })

  it('schickt bei Bildern die verkleinerte Fassung und legt das Original ab', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
    await ladeHoch(t.anna, 'foto.png', 'image/png', 'das-original', [jpeg])
    ki.plane(ruft(['dokument_ablegen', { datei: 'D3', titel: 'Foto' }]), sagt('Ok'))
    const { aktionen } = await frage(t.anna, 'Ablegen', true)
    const inhalt = ki.anfragen.at(-1)?.koerper.messages.flatMap(
      (nachricht: { content: unknown }) => nachricht.content,
    ) as { type: string; source?: { data: string } }[]
    const bild = inhalt.find((block) => block.type === 'image')
    assert.equal(bild?.source?.data, jpeg.toString('base64'))
    const datei = await t.app.inject({
      method: 'GET',
      url: `/api${aktionen[0]?.pfad?.replace('/dokumente', '/documents')}/file`,
      cookies: t.anna.cookies,
    })
    assert.equal(datei.body, 'das-original')
  })

  it('kommt nicht an die DocBase heran', async () => {
    const formular = new FormData()
    formular.append('bereich', 'docbase')
    formular.append('file', new Blob(['geheim'], { type: 'text/plain' }), 'befund.txt')
    const antwort = await t.app.inject({
      method: 'POST',
      url: '/api/documents',
      cookies: t.anna.cookies,
      payload: formular,
    })
    const id = antwort.json().document.id as string
    ki.plane(
      ruft(
        ['dokument_lesen', { id }],
        ['dokument_loeschen', { id }],
        ['dokument_aendern', { id, titel: 'x' }],
        ['dokumente_suchen', { suche: 'befund' }],
      ),
      sagt('Nichts gefunden.'),
    )
    await frage(t.anna, 'Was steht im Befund?', true)
    const [lesen, loeschen, aendern, suche] = ergebnisse(ki.anfragen.at(-1))
    for (const abgelehnt of [lesen, loeschen, aendern]) {
      assert.equal(abgelehnt?.inhalt.fehler, 'Dieses Dokument gibt es nicht.')
    }
    assert.equal(suche?.inhalt.treffer_insgesamt, 0)
  })

  it('räumt die Dateien mit dem Gespräch weg', async () => {
    const ordner = join(t.ordner, 'ablage', '.ki')
    assert.ok(readdirSync(ordner).length > 0)
    const { body } = await ruf<KiStand>(t.anna, 'DELETE', '/api/ki/gespraech')
    assert.deepEqual(body.verlauf, [])
    assert.deepEqual(body.aktionen, [])
    assert.ok(existsSync(ordner))
    assert.deepEqual(readdirSync(ordner), [])
    assert.equal((await dokumente()).length, 2)
  })
})

describe('Werkzeuge', () => {
  const beschreibtGut = (anfrage: Anfrage | undefined): void => {
    const { tools } = anfrage?.koerper as {
      tools: { name: string; description: string; input_schema: Record<string, unknown> }[]
    }
    assert.equal(new Set(tools.map((tool) => tool.name)).size, tools.length)
    for (const { name, description, input_schema: schema } of tools) {
      assert.match(name, /^[a-z0-9_]{1,64}$/)
      assert.ok(description.length > 20, name)
      assert.equal(schema.type, 'object', name)
      for (const verboten of ['$schema', 'anyOf', 'oneOf', 'allOf']) assert.ok(!(verboten in schema), name)
    }
  }

  for (const bereich of ['manager', 'docbase'] as const) {
    it(`beschreibt sie so, wie der Anbieter es verlangt: ${bereich}`, async () => {
      ki.plane(sagt('Hallo.'))
      await frage(t.beat, 'Hallo', false, bereich)
      beschreibtGut(ki.anfragen.at(-1))
      await ruf(t.beat, 'DELETE', `/api/ki/gespraech?bereich=${bereich}`)
    })
  }
})

describe('Finanzen, Haus und Putzhilfe', () => {
  beforeEach(async () => {
    await ruf(t.anna, 'DELETE', '/api/ki/gespraech')
  })

  it('erfasst Einkommen und eine Zahlung in Franken und nimmt sie zurück', async () => {
    ki.plane(
      ruft([
        'einkommen_speichern',
        {
          jahr: 2026,
          monat: 11,
          bisherige: 'behalten',
          eintraege: [{ person_id: t.anna.id, bezeichnung: 'Lohn', betrag_chf: 5432.1 }],
        },
      ]),
      ruft(['zahlung_erfassen', { jahr: 2026, monate: [11], fastopfer_pro_monat_chf: 20 }]),
      ruft(['finanzen_lesen', { jahr: 2026 }]),
      sagt('Erfasst.'),
    )
    const { aktionen, eintrag } = await frage(t.anna, 'Lohn November 5432.10 und Zehnten bezahlt', true)
    assert.deepEqual(aktionen.map((aktion) => aktion.status), ['erledigt', 'erledigt'])
    assert.ok(aktionen[1]?.zeilen.some((z) => z.name === 'Zehnter' && z.wert === 'CHF 543.21'))
    assert.deepEqual(eintrag.nachgesehen, ['Finanzen'])

    const gelesen = ergebnisse(ki.anfragen.at(-1))[0]?.inhalt as {
      monate: { monat: number; einkommen_chf: number }[]
      zahlungen: unknown[]
    }
    assert.deepEqual(
      gelesen.monate.filter((monat) => monat.einkommen_chf > 0).map((monat) => [monat.monat, monat.einkommen_chf]),
      [[11, 5432.1]],
    )
    assert.equal(gelesen.zahlungen.length, 2)
    assert.ok(!JSON.stringify(gelesen).includes('Cents'))

    for (const aktion of [...aktionen].reverse()) {
      assert.equal((await karte(t.anna, aktion, 'rueckgaengig')).status, 200)
    }
    const { body } = await ruf<{ entries: unknown[]; donations: unknown[] }>(
      t.anna,
      'GET',
      '/api/finanzen/2026',
    )
    assert.deepEqual([body.entries, body.donations], [[], []])
  })

  it('verlangt für Heikles immer eine Bestätigung, auch bei „Direkt ausführen"', async () => {
    await ruf(t.anna, 'PUT', '/api/finanzen/2025/monat/1', {
      entries: [{ userId: t.anna.id, label: 'Lohn', amountCents: 500000 }],
    })
    const { body } = await ruf<{ donations: { id: string }[] }>(
      t.anna,
      'POST',
      '/api/finanzen/2025/zahlungen',
      { months: [1], paidOn: '2025-02-01', taxYears: [] },
    )
    const id = body.donations[0]?.id
    ki.plane(ruft(['zahlung_loeschen', { jahr: 2025, id }]), sagt('Bitte bestätigen.'))
    const { aktionen } = await frage(t.anna, 'Lösch die Zahlung', true)
    assert.equal(aktionen[0]?.status, 'offen')
    assert.equal(aktionen[0]?.heikel, true)
    const danach = await karte(t.anna, aktionen[0] as KiAktion, 'bestaetigen')
    assert.equal(danach.body.aktion.status, 'erledigt')
    assert.equal(danach.body.aktion.rueckgaengig, false)
  })

  it('erfasst eine Rechnung fürs Haus und Zinsen der Hypothek', async () => {
    ki.plane(
      ruft(
        [
          'hausrechnung_erfassen',
          {
            art: 'abrechnung',
            nummer: '4711',
            datum: '2026-10-05',
            periode_von: '2026-07-01',
            periode_bis: '2026-09-30',
            sparten: [{ sparte: 'strom', kosten_chf: 210.4, verbrauch: 800 }],
            akonto_abgezogen_chf: 100,
            rechnungsbetrag_chf: 110.4,
          },
        ],
        [
          'hypothek_speichern',
          { name: 'Fest 2030', art: 'fest', betrag_chf: 400000, zinssatz_prozent: 1.25, beginn: '2025-01-01', ende: '2030-01-01' },
        ],
      ),
      ruft(['haus_lesen', {}], ['hypothek_lesen', {}]),
      sagt('Ok'),
    )
    const { aktionen } = await frage(t.anna, 'Erfasse …', true)
    assert.deepEqual(aktionen.map((aktion) => aktion.status), ['erledigt', 'erledigt'])
    const [haus, hypothek] = ergebnisse(ki.anfragen.at(-1))
    const [rechnung] = haus?.inhalt.rechnungen as { sparten: Record<string, unknown>[] }[]
    assert.equal(rechnung?.sparten[0]?.kosten_chf, 210.4)
    assert.equal(rechnung?.sparten[0]?.rappen_je_einheit, 26.3)
    const [vertrag] = hypothek?.inhalt.vertraege as Record<string, unknown>[]
    assert.equal(vertrag?.amount_chf, 400000)
    assert.equal(vertrag?.rateMillipercent, 1250)

    ki.plane(
      ruft([
        'hypothek_zinsen_speichern',
        { jahr: 2026, quartal: 3, eintraege: [{ hypothek_id: vertrag?.id, betrag_chf: 1250 }] },
      ]),
      sagt('Ok'),
    )
    const zinsen = await frage(t.anna, 'Zinsen 3. Quartal: 1250', true)
    assert.equal(zinsen.aktionen[0]?.status, 'erledigt')

    // Mit den Zinsen gingen erfasste Angaben verloren: Das Anlegen lässt sich nicht mehr zurücknehmen.
    assert.equal((await karte(t.anna, aktionen[1] as KiAktion, 'rueckgaengig')).status, 409)
    assert.equal((await karte(t.anna, zinsen.aktionen[0] as KiAktion, 'rueckgaengig')).status, 200)
    assert.equal((await karte(t.anna, aktionen[1] as KiAktion, 'rueckgaengig')).status, 200)
    assert.equal((await karte(t.anna, aktionen[0] as KiAktion, 'rueckgaengig')).status, 200)
  })

  it('erfasst einen Einsatz der Putzhilfe und gibt nichts Persönliches weiter', async () => {
    const { body } = await ruf<{ angestellte: { id: string }[] }>(
      t.anna,
      'POST',
      '/api/putzhilfe/angestellte',
      {
        vorname: 'Muster',
        nachname: 'Person',
        strasse: 'Beispielweg 1',
        plzOrt: '9999 Musterhausen',
        telefon: '000 000 00 00',
        eintritt: '2026-01-01',
        lohnsaetze: [{ gueltigAb: '2026-01-01', betragCents: 3500 }],
      },
    )
    assert.equal(body.angestellte.length, 1)
    ki.plane(
      ruft(['einsatz_speichern', { datum: '2026-12-02', stunden: 2.5 }]),
      ruft(['putzhilfe_lesen', { jahr: 2026 }]),
      sagt('Erfasst.'),
    )
    const { aktionen } = await frage(t.anna, 'Heute 2.5 Stunden', true)
    assert.ok(aktionen[0]?.zeilen.some((zeile) => zeile.wert === '2.5 h'))
    const text = JSON.stringify(ergebnisse(ki.anfragen.at(-1)))
    assert.match(text, /"stunden":2.5/)
    for (const privat of ['Beispielweg', 'Musterhausen', '000 000']) assert.ok(!text.includes(privat))
    assert.equal((await karte(t.anna, aktionen[0] as KiAktion, 'rueckgaengig')).status, 200)
  })
})

describe('Android-Widget', () => {
  let schluessel = ''

  /** Eine Anfrage, wie die Widget-App sie schickt: mit ihrem Schlüssel, ohne Sitzung. */
  const widget = (url: string, payload: object | FormData, bearer = schluessel) =>
    t.app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${bearer}` }, payload })

  before(async () => {
    const { body } = await ruf<{ code: string }>(t.anna, 'POST', '/api/widget/kopplung')
    const antwort = await t.app.inject({
      method: 'POST',
      url: '/api/widget/verbinden',
      payload: { code: body.code, name: 'Testtelefon' },
    })
    schluessel = antwort.json<{ token: string }>().token
  })
  beforeEach(async () => {
    await ruf(t.anna, 'DELETE', '/api/ki/gespraech')
  })

  const hinterlege = async (payload: object): Promise<string> => {
    const antwort = await widget('/api/widget/ki/auftraege', payload)
    assert.equal(antwort.statusCode, 201, antwort.body)
    return antwort.json<{ id: string }>().id
  }

  it('gibt einen Auftrag ab, den nur die eigene Person und nur einmal abholt', async () => {
    const id = await hinterlege({ frage: ' Milch auf die Liste ', direkt: true })
    const pfad = `/api/ki/auftraege/${id}`
    assert.equal((await ruf(t.beat, 'POST', pfad)).status, 404)
    assert.equal((await t.app.inject({ method: 'POST', url: pfad })).statusCode, 401)
    const { body } = await ruf<KiAuftrag>(t.anna, 'POST', pfad)
    assert.deepEqual(body, { frage: 'Milch auf die Liste', direkt: true })
    assert.equal((await ruf(t.anna, 'POST', pfad)).status, 404)
  })

  it('unterscheidet „ohne Schalter" von „nicht direkt"', async () => {
    const id = await hinterlege({ frage: 'Milch' })
    assert.equal((await ruf<KiAuftrag>(t.anna, 'POST', `/api/ki/auftraege/${id}`)).body.direkt, null)
  })

  it('legt eine Datei zur nächsten Frage', async () => {
    const formular = new FormData()
    formular.append('datei', new Blob(['Garantie bis 2028'], { type: 'text/plain' }), 'Garantie.txt')
    assert.equal((await widget('/api/widget/ki/dateien', formular)).statusCode, 201)
    const { body } = await ruf<KiStand>(t.anna, 'GET', '/api/ki')
    assert.deepEqual(
      body.dateien.map((datei) => datei.name),
      ['Garantie.txt'],
    )
    assert.deepEqual((await ruf<KiStand>(t.beat, 'GET', '/api/ki')).body.dateien, [])
  })

  it('kommt mit seinem Schlüssel nicht an den Assistenten selbst', async () => {
    for (const url of ['/api/ki/fragen', '/api/ki/stopp', '/api/ki/auftraege/egal']) {
      assert.equal((await widget(url, { frage: 'Was verdienen wir?' })).statusCode, 401)
    }
    const lesen = await t.app.inject({
      url: '/api/ki',
      headers: { authorization: `Bearer ${schluessel}` },
    })
    assert.equal(lesen.statusCode, 401)
  })

  it('verlangt den Schlüssel, nicht die Sitzung', async () => {
    assert.equal((await ruf(t.anna, 'POST', '/api/widget/ki/auftraege', { frage: 'x' })).status, 401)
    const fremd = await widget('/api/widget/ki/auftraege', { frage: 'x' }, 'x'.repeat(43))
    assert.equal(fremd.statusCode, 401)
  })
})

describe('DocBase', () => {
  const IN_DOCBASE = '?bereich=docbase'
  /** Im Haushalt: Woran der Assistent der DocBase nicht herankommen darf. */
  let haushalt: { dokument: string; notiz: string; kategorie: string }

  const inDocbase = (text: string, direkt = true) => frage(t.anna, text, direkt, 'docbase')
  const stand = async (bereich: Bereich): Promise<KiStand> =>
    (await ruf<KiStand>(t.anna, 'GET', `/api/ki?bereich=${bereich}`)).body
  const kategorien = async (bereich: Bereich): Promise<Category[]> =>
    (await ruf<{ categories: Category[] }>(t.anna, 'GET', `/api/categories?bereich=${bereich}`)).body
      .categories
  const sammlung = async () => ({
    dokumente: (await ruf<{ documents: ManagedDocument[] }>(t.anna, 'GET', `/api/documents${IN_DOCBASE}`))
      .body.documents,
    notizen: (await ruf<{ notes: Note[] }>(t.beat, 'GET', `/api/notes${IN_DOCBASE}`)).body.notes,
  })

  /** Alles im Haushalt, um danach zu sehen, dass sich nichts bewegt hat. */
  const abbildHaushalt = async (): Promise<string> =>
    JSON.stringify([await dokumente(), await notizen(), await kategorien('manager'), await liste()])

  before(async () => {
    const [dokument] = await dokumente()
    const [notiz] = await notizen()
    const [kategorie] = await kategorien('manager')
    assert.ok(dokument && notiz && kategorie)
    haushalt = { dokument: dokument.id, notiz: notiz.id, kategorie: kategorie.id }
  })
  beforeEach(async () => {
    for (const bereich of ['manager', 'docbase']) {
      await ruf(t.anna, 'DELETE', `/api/ki/gespraech?bereich=${bereich}`)
    }
  })

  it('führt je Bereich ein eigenes Gespräch', async () => {
    await ladeHoch(t.anna, 'studie.txt', 'text/plain', 'Studie', [], 'docbase')
    ki.plane(sagt('In der Sammlung.'), sagt('Im Haushalt.'))
    await inDocbase('Was ist das?')
    await frage(t.anna, 'Und hier?')

    const [docbase, manager] = [await stand('docbase'), await stand('manager')]
    assert.deepEqual(docbase.verlauf.map((eintrag) => eintrag.antwort), ['In der Sammlung.'])
    assert.deepEqual(manager.verlauf.map((eintrag) => eintrag.antwort), ['Im Haushalt.'])
    // Der zweiten Frage ist von der ersten nichts anzumerken.
    assert.ok(!JSON.stringify(ki.anfragen.at(-1)?.koerper.messages).includes('Studie'))

    await ruf(t.anna, 'DELETE', '/api/ki/gespraech')
    assert.equal((await stand('manager')).verlauf.length, 0)
    assert.equal((await stand('docbase')).verlauf.length, 1)
  })

  it('beantwortet in beiden gleichzeitig eine Frage', async () => {
    let weiter = (): void => {}
    ki.plane({ ...sagt('Dauerte.'), warte: new Promise<void>((fertig) => (weiter = fertig)) })
    const lange = inDocbase('Denk nach')
    while (!(await stand('docbase')).laeuft) await new Promise((fertig) => setTimeout(fertig, 5))
    while (ki.anfragen.at(-1)?.koerper.messages?.at(-1).content.at(-1).text !== 'Denk nach') {
      await new Promise((fertig) => setTimeout(fertig, 5))
    }
    assert.equal((await stand('manager')).laeuft, false)
    ki.plane(sagt('Schnell.'))
    assert.equal((await frage(t.anna, 'Kurz')).eintrag.antwort, 'Schnell.')
    weiter()
    assert.equal((await lange).eintrag.antwort, 'Dauerte.')
  })

  it('kennt nur Werkzeuge für Dokumente, Notizen und Kategorien', async () => {
    ki.plane(sagt('Hallo.'))
    await inDocbase('Hallo')
    const { tools, system, messages } = ki.anfragen.at(-1)?.koerper as {
      tools: { name: string; input_schema: { properties: Record<string, unknown> } }[]
      system: { text: string }[]
      messages: unknown[]
    }
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [
      'dokument_ablegen',
      'dokument_aendern',
      'dokument_lesen',
      'dokument_loeschen',
      'dokument_zurueckholen',
      'dokumente_suchen',
      'kategorie_loeschen',
      'kategorie_speichern',
      'notiz_aendern',
      'notiz_anlegen',
      'notiz_lesen',
      'notiz_loeschen',
      'notizen_suchen',
      'rueckgaengig',
      'stammdaten_lesen',
    ])
    const ablegen = tools.find((tool) => tool.name === 'dokument_ablegen')
    assert.deepEqual(Object.keys(ablegen?.input_schema.properties ?? {}).sort(), [
      'datei',
      'datum',
      'kategorie_id',
      'notiz',
      'titel',
      'trotz_doppel',
    ])
    assert.match(system[0]?.text ?? '', /«DocBase», einer Sammlung zu medizinischen Themen/)
    // Aus dem Haushalt steht nichts dabei: keine Kategorien, Personen oder Abteilungen.
    const text = JSON.stringify(messages)
    assert.ok(!text.includes(haushalt.kategorie) && !text.includes(t.beat.id))
    assert.ok(!text.includes('abteilungen') && !text.includes('personen'))
  })

  it('legt in der Sammlung ab, und nur dort', async () => {
    const vorher = await abbildHaushalt()
    const { status } = await ladeHoch(t.anna, 'studie.txt', 'text/plain', 'EKG bei Sportlern', [], 'docbase')
    assert.equal(status, 201)
    // Auch solange sie nur im Gespräch liegt, verlässt sie den Ordner der DocBase nicht.
    assert.equal(readdirSync(join(t.ordner, 'ablage', 'DocBase', '.ki')).length, 1)
    assert.equal((await stand('manager')).dateien.length, 0)

    ki.plane(
      ruft(['kategorie_speichern', { name: 'Kardiologie' }]),
      ruft([
        'dokument_ablegen',
        // Die Felder des Haushalts gibt es hier nicht. Nennt die KI sie trotzdem, fallen sie weg.
        { datei: 'D1', titel: 'EKG bei Sportlern', kategorie_id: 'V1', betrag_chf: 12, status: 'erledigt' },
      ]),
      sagt('Abgelegt.'),
    )
    const { aktionen } = await inDocbase('Neue Kategorie Kardiologie, dort ablegen')
    const abgelegt = (await sammlung()).dokumente.find((dokument) => dokument.title === 'EKG bei Sportlern')
    assert.ok(abgelegt)
    assert.equal(abgelegt.amountCents, null)
    assert.equal(abgelegt.status, 'pendent')
    const kardiologie = (await kategorien('docbase')).find(({ name }) => name === 'Kardiologie')
    assert.equal(abgelegt.categoryId, kardiologie?.id)
    assert.equal(aktionen[1]?.pfad, `/${abgelegt.id}`)
    assert.deepEqual(aktionen[1]?.zeilen.map(({ name }) => name), ['Titel', 'Datei', 'Kategorie', 'Datum'])
    assert.equal(await abbildHaushalt(), vorher)

    ki.plane(
      ruft(['dokumente_suchen', { suche: 'sportler' }], ['dokument_lesen', { id: abgelegt.id }]),
      sagt('Gefunden.'),
    )
    await inDocbase('Was habe ich zu Sportlern?')
    const [suche, gelesen] = ergebnisse(ki.anfragen.at(-1))
    assert.equal(suche?.inhalt.treffer_insgesamt, 1)
    assert.equal(gelesen?.inhalt.kategorie, 'Kardiologie')
    assert.ok(!('betrag_chf' in (gelesen?.inhalt ?? {})) && !('zustaendig' in (gelesen?.inhalt ?? {})))

    assert.equal((await karte(t.anna, aktionen[1] as KiAktion, 'rueckgaengig')).status, 200)
    assert.ok(!(await sammlung()).dokumente.some(({ id }) => id === abgelegt.id))
  })

  it('erfasst, ändert und löscht Notizen der Sammlung', async () => {
    const vorher = await abbildHaushalt()
    ki.plane(ruft(['notiz_anlegen', { titel: 'Reanimation', punkte: ['30:2'] }]), sagt('Erfasst.'))
    const { aktionen } = await inDocbase('Checkliste Reanimation')
    // Beat sieht sie auch: Die Sammlung gehört allen.
    const notiz = (await sammlung()).notizen.find(({ title }) => title === 'Reanimation')
    assert.ok(notiz)
    assert.equal(aktionen[0]?.pfad, `/?notiz=${notiz.id}`)

    ki.plane(
      ruft(['notiz_aendern', { id: notiz.id, titel: 'BLS', punkte: [{ text: 'AED', aktion: 'hinzufuegen' }] }]),
      sagt('Ergänzt.'),
    )
    const geaendert = await inDocbase('Ergänze AED')
    assert.equal((await sammlung()).notizen.find(({ id }) => id === notiz.id)?.title, 'BLS')
    const zurueck = await karte(t.anna, geaendert.aktionen[0] as KiAktion, 'rueckgaengig')
    assert.equal(zurueck.status, 200, zurueck.body.error?.message)
    assert.equal((await sammlung()).notizen.find(({ id }) => id === notiz.id)?.body, '[ ] 30:2')

    ki.plane(ruft(['notiz_loeschen', { id: notiz.id }]), sagt('Weg.'))
    await inDocbase('Lösch sie')
    assert.ok(!(await sammlung()).notizen.some(({ id }) => id === notiz.id))
    assert.equal(await abbildHaushalt(), vorher)
  })

  it('kommt nicht an den Haushalt heran', async () => {
    const vorher = await abbildHaushalt()
    const { dokument, notiz, kategorie } = haushalt
    ki.plane(
      ruft(
        ['dokument_lesen', { id: dokument }],
        ['dokument_aendern', { id: dokument, titel: 'x' }],
        ['dokument_loeschen', { id: dokument }],
        ['notiz_lesen', { id: notiz }],
        ['notiz_aendern', { id: notiz, titel: 'x' }],
        ['notiz_loeschen', { id: notiz }],
        ['kategorie_speichern', { id: kategorie, name: 'x' }],
        ['kategorie_speichern', { name: 'x', hauptkategorie_id: kategorie }],
        ['kategorie_loeschen', { id: kategorie }],
        ['notiz_anlegen', { titel: 'x', kategorie_id: kategorie }],
        ['einkauf_hinzufuegen', { eintraege: [{ text: 'Milch' }] }],
        ['einkaufsliste_lesen', {}],
        ['finanzen_lesen', { jahr: 2026 }],
      ),
      ruft(['dokumente_suchen', { kategorie_id: kategorie }], ['notizen_suchen', { kategorie_id: kategorie }]),
      sagt('Das liegt im Manager.'),
    )
    const { aktionen } = await inDocbase('Räum den Haushalt auf')
    assert.deepEqual(aktionen, [])
    const [abgelehnt, gesucht] = [ergebnisse(ki.anfragen.at(-2)), ergebnisse(ki.anfragen.at(-1))]
    assert.equal(abgelehnt.length, 13)
    for (const { inhalt, fehler } of abgelehnt) {
      assert.ok(fehler)
      assert.match(String(inhalt.fehler), /gibt es nicht\.$/)
    }
    assert.deepEqual([gesucht[0]?.inhalt.treffer_insgesamt, gesucht[1]?.inhalt.anzahl], [0, 0])
    assert.equal(await abbildHaushalt(), vorher)
  })

  it('bleibt auch für den Assistenten des Haushalts verschlossen', async () => {
    const [kategorie] = await kategorien('docbase')
    const notiz = (
      await ruf<{ note: Note }>(t.anna, 'POST', '/api/notes', { title: 'Befund', bereich: 'docbase' })
    ).body.note
    assert.ok(kategorie)
    ki.plane(
      ruft(
        ['notiz_lesen', { id: notiz.id }],
        ['notiz_loeschen', { id: notiz.id }],
        ['kategorie_loeschen', { id: kategorie.id }],
        ['notiz_anlegen', { titel: 'x', kategorie_id: kategorie.id }],
      ),
      sagt('Gibt es hier nicht.'),
    )
    const { aktionen } = await frage(t.anna, 'Was steht im Befund?', true)
    assert.deepEqual(aktionen, [])
    assert.ok(ergebnisse(ki.anfragen.at(-1)).every(({ fehler }) => fehler))
    assert.ok((await sammlung()).notizen.some(({ id }) => id === notiz.id))
  })

  it('führt eine Karte dort aus, wo sie entstanden ist, egal woher der Klick kommt', async () => {
    ki.plane(ruft(['notiz_anlegen', { titel: 'Sepsis', text: 'qSOFA' }]), sagt('Bitte bestätigen.'))
    const { aktionen } = await inDocbase('Notiz zu Sepsis', false)
    const vorher = await abbildHaushalt()
    assert.equal((await karte(t.anna, aktionen[0] as KiAktion, 'bestaetigen')).status, 200)
    assert.ok((await sammlung()).notizen.some(({ title }) => title === 'Sepsis'))
    assert.equal(await abbildHaushalt(), vorher)
  })

  it('lehnt einen Bereich ab, den es nicht gibt', async () => {
    assert.equal((await ruf(t.anna, 'GET', '/api/ki?bereich=praxis')).status, 400)
    assert.equal((await ruf(t.anna, 'POST', '/api/ki/fragen?bereich=', { frage: 'Hallo' })).status, 400)
  })
})

describe('Ablauf', () => {
  beforeEach(async () => {
    await ruf(t.anna, 'DELETE', '/api/ki/gespraech')
  })

  it('schickt das Gespräch so weiter, wie es war', async () => {
    ki.plane(ruft(['einkaufsliste_lesen', {}]), sagt('Fünf Dinge.'), sagt('Gern.'))
    await frage(t.anna, 'Was steht auf der Liste?')
    await frage(t.anna, 'Danke')
    const [zweite, dritte] = ki.anfragen.slice(-2)
    const vorher = zweite?.koerper.messages as unknown[]
    assert.deepEqual(dritte?.koerper.messages.slice(0, vorher.length), vorher)
    assert.deepEqual(dritte?.koerper.tools, zweite?.koerper.tools)
    assert.deepEqual(dritte?.koerper.system, zweite?.koerper.system)
    assert.deepEqual(
      dritte?.koerper.messages.map((nachricht: { role: string }) => nachricht.role),
      ['user', 'assistant', 'user', 'assistant', 'user'],
    )
    // Personen und Kategorien nur bei der ersten Frage, ohne E-Mail-Adressen.
    assert.match(JSON.stringify(vorher[0]), /Haushalt/)
    assert.ok(!JSON.stringify(dritte?.koerper).includes('@'))
  })

  it('nimmt eine Aktion auf Wunsch der Person selbst zurück', async () => {
    const vorher = (await liste()).length
    ki.plane(
      ruft(['einkauf_hinzufuegen', { eintraege: [{ text: 'Zimt' }] }]),
      sagt('Zimt ist drauf.'),
      ruft(['rueckgaengig', { nr: 'V1' }]),
      sagt('Wieder weg.'),
    )
    await frage(t.anna, 'Zimt', true)
    assert.equal((await liste()).length, vorher + 1)
    const { aktionen } = await frage(t.anna, 'Doch nicht', true)
    assert.equal(aktionen[0]?.status, 'zurueckgenommen')
    assert.equal((await liste()).length, vorher)
  })

  it('lässt eine unsinnige Eingabe der KI nicht durch', async () => {
    ki.plane(
      ruft(
        ['einkauf_hinzufuegen', { eintraege: 'Milch' }],
        ['gibt_es_nicht', {}],
        ['einkauf_loeschen', { ids: ['../../finanzen'] }],
      ),
      sagt('Das ging nicht.'),
    )
    const { aktionen } = await frage(t.anna, '…', true)
    assert.equal(aktionen.length, 0)
    assert.ok(ergebnisse(ki.anfragen.at(-1)).every((ergebnis) => ergebnis.fehler))
  })

  it('gibt die Frage zurück, wenn schon der erste Aufruf scheitert', async () => {
    await ladeHoch(t.anna, 'a.txt', 'text/plain', 'Inhalt')
    ki.plane({ status: 529, fehler: 'Overloaded' })
    const letzte = (await frageRoh(t.anna, 'Hallo')).at(-1)
    assert.ok(letzte?.art === 'fehler')
    assert.equal(letzte.grund, 'spaeter')
    assert.equal(letzte.eintrag, null)
    const { body } = await ruf<KiStand>(t.anna, 'GET', '/api/ki')
    assert.deepEqual(body.verlauf, [])
    // Die Datei wartet weiter auf die nächste Frage.
    assert.equal(body.dateien.length, 1)
  })

  it('versucht es nochmals, wenn die Verbindung mittendrin abreisst', async () => {
    ki.plane({ ...sagt('Halb fertiger Satz'), reisstAb: true }, sagt('Ganzer Satz.'))
    const { eintrag, zeilen } = await frage(t.anna, 'Hallo')
    assert.equal(eintrag.antwort, 'Ganzer Satz.')
    let text = ''
    for (const zeile of zeilen) if (zeile.art === 'text') text = (zeile.neu ? '' : text) + zeile.text
    assert.equal(text, 'Ganzer Satz.')
  })

  it('behält, was schon getan ist, wenn es später scheitert', async () => {
    ki.plane(
      ruft(['einkauf_hinzufuegen', { eintraege: [{ text: 'Nelken' }] }]),
      { status: 500, fehler: 'kaputt' },
      sagt('Weiter gehts.'),
    )
    const letzte = (await frageRoh(t.anna, 'Nelken', true)).at(-1)
    assert.ok(letzte?.art === 'fehler')
    assert.equal(letzte.eintrag?.aktionen.length, 1)
    assert.ok((await liste()).some((item) => item.text === 'Nelken'))
    const { eintrag } = await frage(t.anna, 'Und jetzt?')
    assert.equal(eintrag.antwort, 'Weiter gehts.')
    const { body } = await ruf<KiStand>(t.anna, 'GET', '/api/ki')
    assert.equal(body.verlauf.length, 2)
    assert.match(body.verlauf[0]?.fehler ?? '', /nicht erreichbar/)
  })

  it('beantwortet je Person eine Frage aufs Mal, lässt sich anhalten und nochmals zuhören', async () => {
    let weiter = (): void => {}
    ki.plane({ ...sagt('Kommt nie an'), warte: new Promise<void>((fertig) => (weiter = fertig)) })
    const laufend = frageRoh(t.anna, 'Denk lange nach')
    while (!ki.anfragen.at(-1)?.koerper.messages?.at(-1).content.at(-1).text?.includes('Denk lange')) {
      await new Promise((fertig) => setTimeout(fertig, 5))
    }
    const zweite = await ruf(t.anna, 'POST', '/api/ki/fragen', { frage: 'Noch eine' })
    assert.equal(zweite.status, 409)
    assert.equal((await ruf<KiStand>(t.anna, 'GET', '/api/ki')).body.laeuft, true)

    const zuhoeren = t.app
      .inject({ method: 'GET', url: '/api/ki/lauf', cookies: t.anna.cookies })
      .then((antwort) => antwort.body)
    await new Promise((fertig) => setTimeout(fertig, 50))
    await ruf(t.anna, 'POST', '/api/ki/stopp')
    const letzte = (await laufend).at(-1)
    assert.ok(letzte?.art === 'fehler' && letzte.grund === 'abgebrochen')
    const gehoert = (await zuhoeren).trim().split('\n').map((zeile) => JSON.parse(zeile) as KiZeile)
    assert.deepEqual(gehoert[0], { art: 'frage', frage: 'Denk lange nach', dateien: [] })
    assert.equal(gehoert.at(-1)?.art, 'fehler')
    weiter()
    const danach = await t.app.inject({ method: 'GET', url: '/api/ki/lauf', cookies: t.anna.cookies })
    assert.equal(danach.statusCode, 204)
  })

  it('schaltet sich ab, wenn das Guthaben fehlt, und prüft auf Wunsch neu', async () => {
    ki.plane({ status: 400, fehler: 'Your credit balance is too low to access the API.' })
    const letzte = (await frageRoh(t.anna, 'Hallo')).at(-1)
    assert.ok(letzte?.art === 'fehler')
    assert.equal(letzte.aus?.grund, 'guthaben')
    assert.equal((await ruf<KiStand>(t.beat, 'GET', '/api/ki')).body.aus?.grund, 'guthaben')
    const { body } = await ruf<KiStand>(t.anna, 'POST', '/api/ki/pruefen')
    assert.equal(body.aus, null)
  })

  it('liest ein PDF als Text, wenn der Anbieter es nicht annimmt', async () => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib')
    const pdf = await PDFDocument.create()
    pdf.addPage().drawText('Police Nummer 12345', { font: await pdf.embedFont(StandardFonts.Helvetica) })
    ki.pdfTokens = 400_000
    await ladeHoch(t.anna, 'police.pdf', 'application/pdf', Buffer.from(await pdf.save({ useObjectStreams: false })))
    ki.plane(sagt('Eine Police.'))
    await frage(t.anna, 'Was ist das?')
    ki.pdfTokens = 2000
    const dokument = (ki.anfragen.at(-1)?.koerper.messages[0].content as Record<string, unknown>[]).find(
      (block) => block.type === 'document',
    ) as { source: { type: string; data: string } } | undefined
    assert.equal(dokument?.source.type, 'text')
    assert.match(dokument?.source.data ?? '', /Police Nummer 12345/)
  })

  it('zählt die Kosten und hält das Monatslimit ein', async () => {
    const { db } = await import('../db/index.ts')
    const { kiVerbrauch } = await import('../db/schema.ts')
    const vorher = (await ruf<KiStand>(t.anna, 'GET', '/api/ki')).body.verbrauch.prozent
    // Abgerissene und angehaltene Antworten zählen mit ihren höchstmöglichen Kosten.
    assert.ok(vorher > 0 && vorher < 5, String(vorher))
    const zeilen = await db.select().from(kiVerbrauch)
    await db.update(kiVerbrauch).set({ mikroDollar: 99_999_000 })
    const anzahl = ki.anfragen.length
    const letzte = (await frageRoh(t.anna, 'Noch etwas')).at(-1)
    assert.ok(letzte?.art === 'fehler' && letzte.grund === 'grenze')
    assert.equal(letzte.verbrauch.prozent, 100)
    assert.equal(ki.anfragen.length, anzahl)
    await db.update(kiVerbrauch).set({ mikroDollar: zeilen[0]?.mikroDollar ?? 0 })
  })
})
