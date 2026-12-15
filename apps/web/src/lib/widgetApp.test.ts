import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { istAndroid, ohneAnfrage, verbindenAnfrage, verbindenIntent, WIDGET_APK } from './widgetApp.ts'

const STATE = 'Abc_def-0123456789ABCDEFGHIJKLMN'

describe('Widget-App', () => {
  it('erkennt Android am User-Agent', () => {
    assert.ok(istAndroid('Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile'))
    assert.ok(!istAndroid('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15'))
    assert.ok(!istAndroid('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0'))
  })

  it('liest nur einen Zufallswert, wie ihn die App erzeugt', () => {
    assert.equal(verbindenAnfrage(`?widget-verbinden=${STATE}`), STATE)
    assert.equal(verbindenAnfrage(`?x=1&widget-verbinden=${STATE}`), STATE)
    assert.equal(verbindenAnfrage(''), null)
    assert.equal(verbindenAnfrage('?widget-verbinden=kurz'), null)
    assert.equal(verbindenAnfrage('?widget-verbinden=abc;end;S.x=1234567890123'), null)
    assert.equal(verbindenAnfrage('?widget-verbinden=%3Cscript%3E0123456789012345'), null)
  })

  it('nimmt die Anfrage aus der Adresse und lässt den Rest', () => {
    assert.equal(ohneAnfrage(`?widget-verbinden=${STATE}`), '')
    assert.equal(ohneAnfrage(`?notiz=n1&widget-verbinden=${STATE}`), '?notiz=n1')
  })

  it('schickt Code und Zufallswert nur an das Paket der App', () => {
    const adresse = verbindenIntent('code-123_abc', STATE, 'https://manager.alae.app/app/')
    assert.equal(
      adresse,
      `intent://verbinden?code=code-123_abc&state=${STATE}#Intent;scheme=manager-widget;package=app.alae.manager;` +
        'S.browser_fallback_url=https%3A%2F%2Fmanager.alae.app%2Fapp%2F;end',
    )
  })

  it('liegt im Bereich des Managers', () => {
    assert.equal(WIDGET_APK, '/app/downloads/manager-widget.apk')
  })
})
