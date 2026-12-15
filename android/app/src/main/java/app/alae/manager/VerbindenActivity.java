package app.alae.manager;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.TextView;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.Locale;

/**
 * Nimmt die Antwort der Web-App entgegen ({@code manager-widget://verbinden?code=…&state=…})
 * und tauscht den Einmal-Code gegen den Schlüssel der Widgets.
 *
 * Nur wenn diese App selbst gefragt hat ({@link Verbindung#anfrageEinloesen}):
 * Jede Webseite kann diese Adresse aufrufen, aber nur die eigene Anfrage
 * kennt den Zufallswert.
 */
public class VerbindenActivity extends Activity {

    @Override
    protected void onCreate(Bundle gespeichert) {
        super.onCreate(gespeichert);
        setContentView(R.layout.verbinden);
        findViewById(R.id.fertig).setOnClickListener(knopf -> finish());
        behandeln(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        behandeln(intent);
    }

    private void behandeln(Intent intent) {
        Uri daten = intent == null ? null : intent.getData();
        String code = daten == null ? null : daten.getQueryParameter("code");
        String state = daten == null ? null : daten.getQueryParameter("state");
        if (code == null || code.isEmpty() || !Verbindung.anfrageEinloesen(this, state)) {
            zeigen(getString(R.string.verbinden_fremd));
            return;
        }
        laeuft(true);
        Context app = getApplicationContext();
        String name = geraeteName();
        Abgleich.arbeit.execute(() -> {
            String meldung;
            try {
                JSONObject antwort = Api.aufrufen(app, "POST", "/api/widget/verbinden",
                        new JSONObject().put("code", code).put("name", name), false);
                Verbindung.speichern(app, antwort.getString("token"), antwort.optString("name"));
                meldung = app.getString(R.string.verbunden_als, antwort.optString("name"));
                // Gleich die Listen holen, damit die Widgets nicht leer dastehen.
                Abgleich.jetzt(app);
            } catch (IOException e) {
                meldung = app.getString(R.string.kein_netz);
            } catch (Api.Abgelehnt e) {
                meldung = app.getString(R.string.verbinden_fehler, e.getMessage());
            } catch (Api.NichtVerbunden | JSONException e) {
                meldung = app.getString(R.string.verbinden_fehler, String.valueOf(e.getMessage()));
            }
            String text = meldung;
            runOnUiThread(() -> zeigen(text));
        });
    }

    private void laeuft(boolean ja) {
        findViewById(R.id.laeuft).setVisibility(ja ? View.VISIBLE : View.GONE);
        if (ja) ((TextView) findViewById(R.id.meldung)).setText(R.string.verbinden_laeuft);
    }

    private void zeigen(String text) {
        laeuft(false);
        ((TextView) findViewById(R.id.meldung)).setText(text);
    }

    /** Wie das Telefon im Manager unter „Widgets" heisst, z. B. „Google Pixel 8". */
    static String geraeteName() {
        String hersteller = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.trim();
        String modell = Build.MODEL == null ? "" : Build.MODEL.trim();
        if (hersteller.isEmpty() || modell.toLowerCase(Locale.ROOT).startsWith(hersteller.toLowerCase(Locale.ROOT))) return modell;
        return Character.toUpperCase(hersteller.charAt(0)) + hersteller.substring(1) + " " + modell;
    }
}
