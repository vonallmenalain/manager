package app.alae.manager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.view.View;
import android.widget.TextView;

import java.util.Arrays;
import java.util.List;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAppWidgetManager;

/**
 * Das Widget «Einkaufsliste»: zeigen, abhaken, rückgängig, offline, neu verbinden.
 */
@RunWith(RobolectricTestRunner.class)
@Config(qualifiers = "w411dp-h891dp-xxhdpi")
public class EinkaufWidgetTest {
    private Application app;
    private ShadowAppWidgetManager widgets;
    private FesterServer server;

    @Before
    public void vorbereiten() {
        app = RuntimeEnvironment.getApplication();
        widgets = shadowOf(AppWidgetManager.getInstance(app));
        server = Hilfe.vorbereiten(app, true);
    }

    private int neuesWidget() {
        return widgets.createWidget(EinkaufWidget.class, R.layout.widget_einkauf);
    }

    private View ansicht(int id) {
        return Hilfe.aufbauen(app, id, 260, 400);
    }

    private String hinweis(int id) {
        TextView h = widgets.getViewFor(id).findViewById(R.id.hinweis);
        return h.getVisibility() == View.VISIBLE ? h.getText().toString() : null;
    }

    @Test
    public void zeigtDieOffenenNachAbteilung() {
        int id = neuesWidget();
        assertEquals("GET /api/widget/einkauf", server.letzte("GET"));
        assertEquals(Arrays.asList("# Früchte & Gemüse", "Äpfel", "Rüebli", "# Molkerei", "Milch", "Joghurt nature",
                "# Sonstiges", "Kerzen"), Hilfe.zeilen(ansicht(id)));
        assertEquals("5 offen", ((TextView) widgets.getViewFor(id).findViewById(R.id.anzahl)).getText().toString());
        assertNull(hinweis(id));
    }

    @Test
    public void abhakenVerschwindetSofortUndGehtZumServer() {
        int id = neuesWidget();
        Hilfe.tippeZeile(ansicht(id), 4); // Milch
        Intent abhaken = Hilfe.zustellen(app, new EinkaufWidget());
        assertEquals(EinkaufWidget.AKTION_ABHAKEN, abhaken.getAction());
        assertEquals("e3", abhaken.getStringExtra(EinkaufWidget.EXTRA_ID));
        assertEquals("PATCH /api/widget/einkauf/e3 {\"erledigt\":true}", server.letzte("PATCH"));
        List<String> zeilen = Hilfe.zeilen(ansicht(id));
        assertFalse(zeilen.contains("Milch"));
        assertEquals(0, Warteschlange.anzahl(app));
        assertEquals("Milch abgehakt · Rückgängig", hinweis(id));
    }

    @Test
    public void rueckgaengigHoltIhnZurueck() {
        int id = neuesWidget();
        Hilfe.tippeZeile(ansicht(id), 4);
        Hilfe.zustellen(app, new EinkaufWidget());
        assertTrue(widgets.getViewFor(id).findViewById(R.id.hinweis).performClick());
        Intent zurueck = Hilfe.zustellen(app, new EinkaufWidget());
        assertEquals(EinkaufWidget.AKTION_RUECKGAENGIG, zurueck.getAction());
        assertEquals("PATCH /api/widget/einkauf/e3 {\"erledigt\":false}", server.letzte("PATCH"));
        assertNull(hinweis(id));
    }

    @Test
    public void offlineAbhakenWartetUndGehtSpaeterRaus() {
        int id = neuesWidget();
        server.offline = true;
        Hilfe.tippeZeile(ansicht(id), 1); // Äpfel
        Hilfe.zustellen(app, new EinkaufWidget());
        // weg ist er trotzdem – und der Auftrag wartet
        assertFalse(Hilfe.zeilen(ansicht(id)).contains("Äpfel"));
        assertEquals(1, Warteschlange.anzahl(app));
        assertTrue(Abgleich.offline(app));
        // Netz wieder da: Aktualisieren schickt ihn los
        server.offline = false;
        assertTrue(widgets.getViewFor(id).findViewById(R.id.aktualisieren).performClick());
        Hilfe.zustellen(app, new EinkaufWidget());
        assertEquals(0, Warteschlange.anzahl(app));
        assertEquals("PATCH /api/widget/einkauf/e1 {\"erledigt\":true}", server.letzte("PATCH"));
        assertFalse(Hilfe.zeilen(ansicht(id)).contains("Äpfel"));
        assertFalse(Abgleich.offline(app));
    }

    @Test
    public void offlineZeigtWasWartet() {
        int id = neuesWidget();
        server.offline = true;
        Einkauf.hinzufuegen(app, "Brot");
        Abgleich.jetzt(app);
        assertEquals("Offline – 1 Änderung wartet", hinweis(id));
        // Neues steht sofort da, eigens markiert
        List<String> zeilen = Hilfe.zeilen(ansicht(id));
        assertEquals("# Noch nicht übertragen", zeilen.get(zeilen.size() - 2));
        assertEquals("Brot", zeilen.get(zeilen.size() - 1));
    }

    @Test
    public void neuerEintragNochOfflineAbgehaktGehtGarNichtRaus() {
        int id = neuesWidget();
        server.offline = true;
        Einkauf.hinzufuegen(app, "Brot");
        String brot = Einkauf.zeilen(app).get(Einkauf.zeilen(app).size() - 1).id;
        Einkauf.abhaken(app, brot);
        assertEquals(0, Warteschlange.anzahl(app));
        server.offline = false;
        Abgleich.jetzt(app);
        assertNull(server.letzte("POST"));
        assertFalse(Hilfe.zeilen(ansicht(id)).contains("Brot"));
    }

    @Test
    public void ohneVerbindungZeigtEsVerbinden() {
        Hilfe.vorbereiten(app, false);
        int id = neuesWidget();
        View v = widgets.getViewFor(id);
        assertEquals(View.VISIBLE, v.findViewById(R.id.nicht_verbunden).getVisibility());
        assertEquals(View.GONE, v.findViewById(R.id.liste).getVisibility());
        assertTrue(v.findViewById(R.id.verbinden).performClick());
        Intent start = shadowOf(app).getNextStartedActivity();
        assertEquals(StartActivity.class.getName(), start.getComponent().getClassName());
        assertEquals(StartActivity.AKTION_VERBINDEN, start.getAction());
    }

    @Test
    public void imManagerGetrenntHeisstNeuVerbinden() {
        int id = neuesWidget();
        Verbindung.speichern(app, "alter-schluessel-der-nicht-mehr-gilt", "Test");
        Abgleich.jetzt(app);
        assertFalse(Verbindung.verbunden(app));
        assertEquals(View.VISIBLE, widgets.getViewFor(id).findViewById(R.id.nicht_verbunden).getVisibility());
    }

    @Test
    public void kopfOeffnetDieEinkaufslisteImManager() {
        int id = neuesWidget();
        assertTrue(widgets.getViewFor(id).findViewById(R.id.kopf).performClick());
        Intent start = shadowOf(app).getNextStartedActivity();
        assertNotNull(start);
        assertEquals("https://manager.alae.app/app/einkauf", start.getDataString());
    }

    @Test
    public void plusOeffnetDieEingabe() {
        int id = neuesWidget();
        assertTrue(widgets.getViewFor(id).findViewById(R.id.hinzufuegen).performClick());
        Intent start = shadowOf(app).getNextStartedActivity();
        assertEquals(EingabeActivity.class.getName(), start.getComponent().getClassName());
        assertEquals(EingabeActivity.EINKAUF, start.getStringExtra(EingabeActivity.EXTRA_ART));
    }

    @Test
    public void schmalOhneAnzahl() {
        int id = neuesWidget();
        assertEquals(View.VISIBLE, Hilfe.aufbauen(app, id, 260, 400).findViewById(R.id.anzahl).getVisibility());
        assertEquals(View.GONE, Hilfe.aufbauen(app, id, 200, 200).findViewById(R.id.anzahl).getVisibility());
    }

    @Test
    public void jedesWidgetHatEigeneKnoepfe() {
        assertFalse(Oeffnen.code(1, 15) == Oeffnen.code(2, 0));
    }
}
