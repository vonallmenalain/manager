package app.alae.manager;

import static org.junit.Assert.assertEquals;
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

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAppWidgetManager;

/**
 * Das Widget «Notizen»: die letzten, bestimmte, antippen, neue Notiz, offline.
 */
@RunWith(RobolectricTestRunner.class)
@Config(qualifiers = "w411dp-h891dp-xxhdpi")
public class NotizenWidgetTest {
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
        return widgets.createWidget(NotizenWidget.class, R.layout.widget_notizen);
    }

    private View ansicht(int id) {
        return Hilfe.aufbauen(app, id, 260, 400);
    }

    private String leer(int id) {
        View v = ansicht(id);
        TextView leer = v.findViewById(R.id.leer);
        return leer.getText().toString();
    }

    @Test
    public void zeigtDieDreiZuletztBearbeiteten() {
        int id = neuesWidget();
        assertEquals("GET /api/widget/notizen?anzahl=3", server.letzte("GET"));
        assertEquals(Arrays.asList(
                "Ferien: ☐ Koffer packen\n☐ Pflanzen giessen\n☑ Hotel buchen",
                "Geschenkideen: Buch, Kochkurs, Konzertkarten",
                "Velo in den Service bringen"), Hilfe.zeilen(ansicht(id)));
    }

    @Test
    public void antippenOeffnetDieNotizImManager() {
        int id = neuesWidget();
        Hilfe.tippeZeile(ansicht(id), 1, R.id.karte);
        Intent start = shadowOf(app).getNextStartedActivity();
        assertNotNull(start);
        assertEquals(StartActivity.class.getName(), start.getComponent().getClassName());
        assertEquals("https://manager.alae.app/app/notizen?notiz=n2", start.getDataString());
    }

    @Test
    public void bestimmteNotizenInDerGewaehltenReihenfolge() {
        int id = neuesWidget();
        NotizenWidget.einstellen(app, id, NotizenWidget.AUSWAHL, 3, "n4,n1");
        Abgleich.jetzt(app);
        assertEquals("GET /api/widget/notizen?ids=n4,n1", server.letzte("GET"));
        assertEquals(Arrays.asList(
                "Rezepte: Risotto: Reis, Bouillon, Parmesan",
                "Ferien: ☐ Koffer packen\n☐ Pflanzen giessen\n☑ Hotel buchen"), Hilfe.zeilen(ansicht(id)));
    }

    @Test
    public void ohneAuswahlEinHinweisStattLeererKarte() {
        int id = neuesWidget();
        NotizenWidget.einstellen(app, id, NotizenWidget.AUSWAHL, 3, "");
        Abgleich.jetzt(app);
        assertEquals(0, Hilfe.zeilen(ansicht(id)).size());
        assertEquals(app.getString(R.string.notizen_keine_gewaehlt), leer(id));
    }

    @Test
    public void mehrOderWenigerAlsDrei() {
        int id = neuesWidget();
        NotizenWidget.einstellen(app, id, NotizenWidget.ZULETZT, 1, "");
        Abgleich.jetzt(app);
        assertEquals("GET /api/widget/notizen?anzahl=1", server.letzte("GET"));
        assertEquals(1, Hilfe.zeilen(ansicht(id)).size());
    }

    @Test
    public void jedesWidgetMitEigenerEinstellung() {
        int erstes = neuesWidget();
        int zweites = neuesWidget();
        NotizenWidget.einstellen(app, zweites, NotizenWidget.AUSWAHL, 3, "n3");
        Abgleich.jetzt(app);
        assertEquals(3, Hilfe.zeilen(ansicht(erstes)).size());
        assertEquals(Arrays.asList("Velo in den Service bringen"), Hilfe.zeilen(ansicht(zweites)));
        new NotizenWidget().onDeleted(app, new int[] {zweites});
        assertEquals(NotizenWidget.ZULETZT, NotizenWidget.modus(app, zweites));
        assertEquals("", NotizenWidget.auswahl(app, zweites));
    }

    @Test
    public void offlineBleibtDerLetzteStand() {
        int id = neuesWidget();
        server.offline = true;
        Abgleich.jetzt(app);
        assertEquals(3, Hilfe.zeilen(ansicht(id)).size());
        TextView hinweis = widgets.getViewFor(id).findViewById(R.id.hinweis);
        assertEquals(View.VISIBLE, hinweis.getVisibility());
        assertTrue(hinweis.getText().toString().startsWith("Offline · Stand "));
        // wieder Netz: Aktualisieren holt den neuen Stand, der Hinweis geht weg
        server.offline = false;
        assertTrue(widgets.getViewFor(id).findViewById(R.id.aktualisieren).performClick());
        Hilfe.zustellen(app, new NotizenWidget());
        assertEquals(View.GONE, widgets.getViewFor(id).findViewById(R.id.hinweis).getVisibility());
    }

    @Test
    public void plusSchreibtEineNeueNotiz() {
        int id = neuesWidget();
        assertTrue(widgets.getViewFor(id).findViewById(R.id.hinzufuegen).performClick());
        Intent start = shadowOf(app).getNextStartedActivity();
        assertEquals(EingabeActivity.class.getName(), start.getComponent().getClassName());
        assertEquals(EingabeActivity.NOTIZ, start.getStringExtra(EingabeActivity.EXTRA_ART));
    }

    @Test
    public void titelOeffnetAlleNotizen() {
        int id = neuesWidget();
        assertTrue(widgets.getViewFor(id).findViewById(R.id.titel).performClick());
        assertEquals("https://manager.alae.app/app/notizen", shadowOf(app).getNextStartedActivity().getDataString());
    }

    @Test
    public void ohneVerbindungZeigtEsVerbinden() {
        Hilfe.vorbereiten(app, false);
        int id = neuesWidget();
        View v = widgets.getViewFor(id);
        assertEquals(View.VISIBLE, v.findViewById(R.id.nicht_verbunden).getVisibility());
        assertEquals(View.GONE, v.findViewById(R.id.liste).getVisibility());
        assertNull(server.letzte("GET"));
    }

    @Test
    public void farbeWieImManager() {
        assertEquals(R.drawable.notiz_gelb, NotizenWidget.hintergrund("gelb"));
        assertEquals(R.drawable.notiz_default, NotizenWidget.hintergrund("unbekannt"));
        assertEquals(R.drawable.notiz_default, NotizenWidget.hintergrund(null));
    }
}
