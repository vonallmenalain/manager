package app.alae.manager;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Das kleine Fenster über dem Startbildschirm: ein neuer Eintrag für die
 * Einkaufsliste oder eine neue Notiz – ohne den Manager zu öffnen.
 *
 * Gespeichert wird in die {@link Warteschlange}: Das geht auch ohne Netz, und
 * der {@link Abgleich} schickt es los, sobald es geht.
 */
public class EingabeActivity extends Activity {
    static final String EXTRA_ART = "app.alae.manager.ART";
    static final String EINKAUF = "einkauf";
    static final String NOTIZ = "notiz";

    private final List<String> hinzugefuegt = new ArrayList<>();

    @Override
    protected void onCreate(Bundle gespeichert) {
        super.onCreate(gespeichert);
        if (!Verbindung.verbunden(this)) {
            // Ohne Verbindung wüsste niemand, wohin damit.
            Toast.makeText(this, R.string.zuerst_verbinden, Toast.LENGTH_LONG).show();
            startActivity(new Intent(this, StartActivity.class)
                    .setAction(StartActivity.AKTION_VERBINDEN)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            finish();
            return;
        }
        if (NOTIZ.equals(getIntent().getStringExtra(EXTRA_ART))) notiz();
        else einkauf();
    }

    private void einkauf() {
        setContentView(R.layout.eingabe_einkauf);
        EditText feld = findViewById(R.id.text);
        findViewById(R.id.hinzufuegen).setOnClickListener(knopf -> eintragen(feld));
        findViewById(R.id.fertig).setOnClickListener(knopf -> finish());
        // „Fertig" auf der Tastatur trägt ein und lässt sie offen – für den nächsten.
        feld.setOnEditorActionListener((TextView v, int aktion, KeyEvent taste) -> {
            if (aktion == EditorInfo.IME_ACTION_DONE || taste != null && taste.getKeyCode() == KeyEvent.KEYCODE_ENTER) {
                eintragen(feld);
                return true;
            }
            return false;
        });
        feld.requestFocus();
    }

    private void eintragen(EditText feld) {
        String text = feld.getText().toString().trim();
        if (text.isEmpty()) return;
        Einkauf.hinzufuegen(this, text);
        hinzugefuegt.add(text);
        feld.setText("");
        TextView meldung = findViewById(R.id.meldung);
        meldung.setText(getString(R.string.eben_hinzugefuegt, String.join(", ", hinzugefuegt)));
        meldung.setVisibility(View.VISIBLE);
        // Steht sofort im Widget (mit Uhr), geht dann zum Server.
        EinkaufWidget.alleZeichnen(this);
        Abgleich.imHintergrund(this, null);
    }

    private void notiz() {
        setContentView(R.layout.eingabe_notiz);
        findViewById(R.id.abbrechen).setOnClickListener(knopf -> finish());
        findViewById(R.id.speichern).setOnClickListener(knopf -> speichern());
        findViewById(R.id.text).requestFocus();
    }

    private void speichern() {
        String titel = ((EditText) findViewById(R.id.titel)).getText().toString().trim();
        String text = ((EditText) findViewById(R.id.text)).getText().toString();
        boolean geteilt = ((CheckBox) findViewById(R.id.teilen)).isChecked();
        if (titel.isEmpty() && text.trim().isEmpty()) {
            TextView meldung = findViewById(R.id.meldung);
            meldung.setText(R.string.notiz_leer);
            meldung.setVisibility(View.VISIBLE);
            return;
        }
        notizMerken(this, titel, text.trim(), geteilt);
        Toast.makeText(this, Abgleich.offline(this) ? R.string.notiz_wartet : R.string.notiz_gespeichert,
                Toast.LENGTH_SHORT).show();
        Abgleich.imHintergrund(this, null);
        finish();
    }

    /** Eine neue Notiz in die Warteschlange – mit einer Kennung vom Telefon. */
    static void notizMerken(Context context, String titel, String text, boolean geteilt) {
        try {
            Warteschlange.anhaengen(context, new JSONObject()
                    .put("art", Warteschlange.NOTIZ)
                    .put("id", UUID.randomUUID().toString())
                    .put("titel", titel)
                    .put("text", text)
                    .put("geteilt", geteilt));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }
}
