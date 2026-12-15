package app.alae.manager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.TextView;

import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowToast;

/**
 * Das Eingabefenster: Einträge für die Einkaufsliste und neue Notizen, ohne
 * den Manager zu öffnen – auch ohne Netz.
 */
@RunWith(RobolectricTestRunner.class)
@Config(qualifiers = "w411dp-h891dp-xxhdpi")
public class EingabeTest {
    private Application app;
    private FesterServer server;

    @Before
    public void vorbereiten() {
        app = RuntimeEnvironment.getApplication();
        server = Hilfe.vorbereiten(app, true);
    }

    private EingabeActivity oeffnen(String art) {
        return Robolectric.buildActivity(EingabeActivity.class, Oeffnen.eingabe(app, art)).setup().get();
    }

    @Test
    public void mehrereEintraegeHintereinander() throws Exception {
        int widget = shadowOf(AppWidgetManager.getInstance(app)).createWidget(EinkaufWidget.class, R.layout.widget_einkauf);
        EingabeActivity a = oeffnen(EingabeActivity.EINKAUF);
        EditText feld = a.findViewById(R.id.text);
        feld.setText("  Brot ");
        assertTrue(a.findViewById(R.id.hinzufuegen).performClick());
        JSONObject brot = new JSONObject(server.letzte("POST /api/widget/einkauf").replace("POST /api/widget/einkauf ", ""));
        assertEquals("Brot", brot.getString("text"));
        assertTrue(brot.getString("id").length() >= 20);
        // „Fertig" auf der Tastatur trägt auch ein – das Fenster bleibt offen
        feld.setText("Butter");
        feld.onEditorAction(EditorInfo.IME_ACTION_DONE);
        assertTrue(server.letzte("POST").contains("\"text\":\"Butter\""));
        assertEquals("", feld.getText().toString());
        assertEquals("Hinzugefügt: Brot, Butter", ((TextView) a.findViewById(R.id.meldung)).getText().toString());
        assertFalse(a.isFinishing());
        assertTrue(Hilfe.zeilen(Hilfe.aufbauen(app, widget, 260, 400)).contains("Butter"));
        assertTrue(a.findViewById(R.id.fertig).performClick());
        assertTrue(a.isFinishing());
    }

    @Test
    public void leererEintragTutNichts() {
        EingabeActivity a = oeffnen(EingabeActivity.EINKAUF);
        ((EditText) a.findViewById(R.id.text)).setText("   ");
        a.findViewById(R.id.hinzufuegen).performClick();
        assertNull(server.letzte("POST"));
        assertEquals(View.GONE, a.findViewById(R.id.meldung).getVisibility());
    }

    @Test
    public void ohneNetzWartetDerEintrag() {
        server.offline = true;
        EingabeActivity a = oeffnen(EingabeActivity.EINKAUF);
        ((EditText) a.findViewById(R.id.text)).setText("Eier");
        a.findViewById(R.id.hinzufuegen).performClick();
        assertEquals(1, Warteschlange.anzahl(app));
        server.offline = false;
        Abgleich.jetzt(app);
        assertEquals(0, Warteschlange.anzahl(app));
        assertTrue(server.letzte("POST").contains("\"text\":\"Eier\""));
    }

    @Test
    public void neueNotizNurFuerMich() throws Exception {
        EingabeActivity a = oeffnen(EingabeActivity.NOTIZ);
        CheckBox teilen = a.findViewById(R.id.teilen);
        assertFalse(teilen.isChecked());
        ((EditText) a.findViewById(R.id.titel)).setText(" Anrufen ");
        ((EditText) a.findViewById(R.id.text)).setText("Garage wegen Termin\n");
        assertTrue(a.findViewById(R.id.speichern).performClick());
        JSONObject notiz = new JSONObject(server.letzte("POST /api/widget/notizen").replace("POST /api/widget/notizen ", ""));
        assertEquals("Anrufen", notiz.getString("titel"));
        assertEquals("Garage wegen Termin", notiz.getString("text"));
        assertFalse(notiz.getBoolean("geteilt"));
        assertTrue(a.isFinishing());
        assertEquals("Notiz gespeichert", ShadowToast.getTextOfLatestToast());
    }

    @Test
    public void geteilteNotiz() {
        EingabeActivity a = oeffnen(EingabeActivity.NOTIZ);
        ((EditText) a.findViewById(R.id.text)).setText("Für alle");
        ((CheckBox) a.findViewById(R.id.teilen)).setChecked(true);
        a.findViewById(R.id.speichern).performClick();
        assertTrue(server.letzte("POST /api/widget/notizen").contains("\"geteilt\":true"));
    }

    @Test
    public void leereNotizBleibtOffen() {
        EingabeActivity a = oeffnen(EingabeActivity.NOTIZ);
        ((EditText) a.findViewById(R.id.text)).setText("  \n ");
        a.findViewById(R.id.speichern).performClick();
        assertNull(server.letzte("POST"));
        assertFalse(a.isFinishing());
        assertEquals("Die Notiz ist leer.", ((TextView) a.findViewById(R.id.meldung)).getText().toString());
    }

    @Test
    public void notizOhneNetzGehtSpaeterRaus() {
        // ein Widget auf dem Startbildschirm hat gemerkt, dass kein Netz da ist
        shadowOf(AppWidgetManager.getInstance(app)).createWidget(EinkaufWidget.class, R.layout.widget_einkauf);
        server.offline = true;
        Abgleich.jetzt(app);
        assertTrue(Abgleich.offline(app));
        EingabeActivity a = oeffnen(EingabeActivity.NOTIZ);
        ((EditText) a.findViewById(R.id.text)).setText("Später senden");
        a.findViewById(R.id.speichern).performClick();
        assertEquals(app.getString(R.string.notiz_wartet), ShadowToast.getTextOfLatestToast());
        assertEquals(1, Warteschlange.anzahl(app));
        server.offline = false;
        Abgleich.jetzt(app);
        assertEquals(0, Warteschlange.anzahl(app));
        assertTrue(server.letzte("POST /api/widget/notizen").contains("Später senden"));
    }

    @Test
    public void ohneVerbindungZuerstVerbinden() {
        Hilfe.vorbereiten(app, false);
        EingabeActivity a = oeffnen(EingabeActivity.NOTIZ);
        assertTrue(a.isFinishing());
        assertEquals(app.getString(R.string.zuerst_verbinden), ShadowToast.getTextOfLatestToast());
        Intent start = shadowOf(app).getNextStartedActivity();
        assertEquals(StartActivity.AKTION_VERBINDEN, start.getAction());
    }
}
