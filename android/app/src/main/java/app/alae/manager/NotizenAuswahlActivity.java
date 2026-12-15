package app.alae.manager;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.util.SparseBooleanArray;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import android.widget.RadioGroup;
import android.widget.Spinner;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Welche Notizen das Widget zeigt: die zuletzt bearbeiteten (wie viele) oder
 * bestimmte. Öffnet sich über «Einstellungen» beim Widget – beim Platzieren
 * fragt es nicht (configuration_optional) und zeigt die letzten drei.
 */
public class NotizenAuswahlActivity extends Activity {
    static final Integer[] ANZAHLEN = {1, 2, 3, 4, 5, 6, 8, 10};

    private int widget = AppWidgetManager.INVALID_APPWIDGET_ID;
    private final List<String> ids = new ArrayList<>();
    private ArrayAdapter<String> titel;

    @Override
    protected void onCreate(Bundle gespeichert) {
        super.onCreate(gespeichert);
        Bundle extras = getIntent().getExtras();
        if (extras != null) widget = extras.getInt(AppWidgetManager.EXTRA_APPWIDGET_ID, widget);
        // Zurück ohne Speichern ändert nichts.
        setResult(RESULT_CANCELED, ergebnis());
        if (widget == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish();
            return;
        }
        setContentView(R.layout.auswahl);

        Spinner anzahl = findViewById(R.id.anzahl);
        ArrayAdapter<Integer> zahlen = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, ANZAHLEN);
        zahlen.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        anzahl.setAdapter(zahlen);
        int jetzt = Arrays.asList(ANZAHLEN).indexOf(NotizenWidget.anzahl(this, widget));
        anzahl.setSelection(jetzt < 0 ? 2 : jetzt);

        titel = new ArrayAdapter<>(this, android.R.layout.simple_list_item_multiple_choice, new ArrayList<>());
        ListView liste = findViewById(R.id.notizen);
        liste.setAdapter(titel);

        RadioGroup modus = findViewById(R.id.modus);
        modus.setOnCheckedChangeListener((gruppe, gewaehlt) -> sichtbar(gewaehlt == R.id.bestimmte));
        boolean auswahl = NotizenWidget.AUSWAHL.equals(NotizenWidget.modus(this, widget));
        modus.check(auswahl ? R.id.bestimmte : R.id.zuletzt);
        sichtbar(auswahl);

        findViewById(R.id.abbrechen).setOnClickListener(knopf -> finish());
        findViewById(R.id.speichern).setOnClickListener(knopf -> speichern());
        laden();
    }

    private Intent ergebnis() {
        return new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widget);
    }

    private void sichtbar(boolean bestimmte) {
        findViewById(R.id.notizen).setVisibility(bestimmte ? View.VISIBLE : View.INVISIBLE);
        findViewById(R.id.anzahl_zeile).setVisibility(bestimmte ? View.GONE : View.VISIBLE);
    }

    private void meldung(int text) {
        TextView m = findViewById(R.id.meldung);
        m.setText(text);
        m.setVisibility(View.VISIBLE);
    }

    /** Alle Notizen zum Auswählen – gleich geordnet wie in der App. */
    private void laden() {
        if (!Verbindung.verbunden(this)) {
            meldung(R.string.zuerst_verbinden);
            return;
        }
        Context app = getApplicationContext();
        Abgleich.arbeit.execute(() -> {
            JSONArray notizen = null;
            try {
                notizen = Api.aufrufen(app, "GET", "/api/widget/notizen?alle=1", null, true).optJSONArray("notizen");
            } catch (IOException | Api.NichtVerbunden | Api.Abgelehnt e) {
                runOnUiThread(() -> meldung(R.string.kein_netz));
            }
            JSONArray geladen = notizen;
            if (geladen != null) runOnUiThread(() -> zeigen(geladen));
        });
    }

    private void zeigen(JSONArray notizen) {
        if (isFinishing()) return;
        Set<String> gewaehlt = new HashSet<>(Arrays.asList(NotizenWidget.auswahl(this, widget).split(",")));
        ids.clear();
        titel.clear();
        for (int i = 0; i < notizen.length(); i++) {
            JSONObject n = notizen.optJSONObject(i);
            if (n == null) continue;
            ids.add(n.optString("id"));
            String t = n.optString("titel");
            if (t.isEmpty()) t = n.optString("text").split("\n", 2)[0];
            titel.add(t.isEmpty() ? getString(R.string.ohne_titel) : t);
        }
        titel.notifyDataSetChanged();
        ListView liste = findViewById(R.id.notizen);
        for (int i = 0; i < ids.size(); i++) liste.setItemChecked(i, gewaehlt.contains(ids.get(i)));
    }

    private void speichern() {
        boolean bestimmte = ((RadioGroup) findViewById(R.id.modus)).getCheckedRadioButtonId() == R.id.bestimmte;
        Integer anzahl = (Integer) ((Spinner) findViewById(R.id.anzahl)).getSelectedItem();
        List<String> auswahl = new ArrayList<>();
        SparseBooleanArray markiert = ((ListView) findViewById(R.id.notizen)).getCheckedItemPositions();
        for (int i = 0; i < ids.size(); i++) if (markiert.get(i)) auswahl.add(ids.get(i));
        // Noch nicht geladen (kein Netz): die bisherige Auswahl behalten.
        String gespeicherteIds = ids.isEmpty() ? NotizenWidget.auswahl(this, widget) : String.join(",", auswahl);
        NotizenWidget.einstellen(this, widget,
                bestimmte ? NotizenWidget.AUSWAHL : NotizenWidget.ZULETZT,
                anzahl == null ? NotizenWidget.ANZAHL_STANDARD : anzahl,
                gespeicherteIds);
        AppWidgetManager.getInstance(this).updateAppWidget(widget, NotizenWidget.ansicht(this, widget));
        Abgleich.imHintergrund(this, null);
        setResult(RESULT_OK, ergebnis());
        finish();
    }
}
