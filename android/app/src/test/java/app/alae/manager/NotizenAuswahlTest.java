package app.alae.manager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.app.Application;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.view.View;
import android.widget.ListView;
import android.widget.RadioGroup;
import android.widget.Spinner;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

/**
 * Die Einstellungen des Notizen-Widgets: die letzten (wie viele) oder bestimmte.
 */
@RunWith(RobolectricTestRunner.class)
@Config(qualifiers = "w411dp-h891dp-xxhdpi")
public class NotizenAuswahlTest {
    private Application app;
    private FesterServer server;
    private int widget;

    @Before
    public void vorbereiten() {
        app = RuntimeEnvironment.getApplication();
        server = Hilfe.vorbereiten(app, true);
        widget = shadowOf(AppWidgetManager.getInstance(app)).createWidget(NotizenWidget.class, R.layout.widget_notizen);
    }

    private NotizenAuswahlActivity oeffnen(int id) {
        Intent i = new Intent(AppWidgetManager.ACTION_APPWIDGET_CONFIGURE).setClass(app, NotizenAuswahlActivity.class)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        return Robolectric.buildActivity(NotizenAuswahlActivity.class, i).setup().get();
    }

    private static List<String> titel(Activity a) {
        ListView liste = a.findViewById(R.id.notizen);
        List<String> t = new ArrayList<>();
        for (int i = 0; i < liste.getAdapter().getCount(); i++) t.add(String.valueOf(liste.getAdapter().getItem(i)));
        return t;
    }

    @Test
    public void bestimmteWaehlen() {
        NotizenAuswahlActivity a = oeffnen(widget);
        assertEquals("GET /api/widget/notizen?alle=1", server.letzte("GET /api/widget/notizen?alle"));
        assertEquals(Arrays.asList("Ferien", "Geschenkideen", "Velo in den Service bringen", "Rezepte"), titel(a));
        // zuerst „die letzten": die Liste ist verborgen
        assertEquals(View.INVISIBLE, a.findViewById(R.id.notizen).getVisibility());
        ((RadioGroup) a.findViewById(R.id.modus)).check(R.id.bestimmte);
        assertEquals(View.VISIBLE, a.findViewById(R.id.notizen).getVisibility());
        assertEquals(View.GONE, a.findViewById(R.id.anzahl_zeile).getVisibility());
        ListView liste = a.findViewById(R.id.notizen);
        liste.setItemChecked(3, true);
        liste.setItemChecked(1, true);
        assertTrue(a.findViewById(R.id.speichern).performClick());
        assertEquals(NotizenWidget.AUSWAHL, NotizenWidget.modus(app, widget));
        assertEquals("n2,n4", NotizenWidget.auswahl(app, widget));
        assertEquals(Activity.RESULT_OK, shadowOf(a).getResultCode());
        assertEquals(widget, shadowOf(a).getResultIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1));
        assertTrue(a.isFinishing());
        // das Widget lädt gleich die gewählten
        assertEquals("GET /api/widget/notizen?ids=n2,n4", server.letzte("GET"));
        assertEquals(2, Hilfe.zeilen(Hilfe.aufbauen(app, widget, 260, 400)).size());
    }

    @Test
    public void wiederOeffnenZeigtDieAuswahl() {
        NotizenWidget.einstellen(app, widget, NotizenWidget.AUSWAHL, 3, "n3");
        NotizenAuswahlActivity a = oeffnen(widget);
        assertEquals(R.id.bestimmte, ((RadioGroup) a.findViewById(R.id.modus)).getCheckedRadioButtonId());
        ListView liste = a.findViewById(R.id.notizen);
        assertTrue(liste.isItemChecked(2));
        assertEquals(1, liste.getCheckedItemCount());
    }

    @Test
    public void dieLetztenFuenf() {
        NotizenAuswahlActivity a = oeffnen(widget);
        Spinner anzahl = a.findViewById(R.id.anzahl);
        assertEquals(3, anzahl.getSelectedItem());
        anzahl.setSelection(Arrays.asList(NotizenAuswahlActivity.ANZAHLEN).indexOf(5));
        a.findViewById(R.id.speichern).performClick();
        assertEquals(NotizenWidget.ZULETZT, NotizenWidget.modus(app, widget));
        assertEquals(5, NotizenWidget.anzahl(app, widget));
        assertEquals("GET /api/widget/notizen?anzahl=5", server.letzte("GET"));
    }

    @Test
    public void abbrechenAendertNichts() {
        NotizenWidget.einstellen(app, widget, NotizenWidget.AUSWAHL, 3, "n3");
        NotizenAuswahlActivity a = oeffnen(widget);
        ((RadioGroup) a.findViewById(R.id.modus)).check(R.id.zuletzt);
        a.findViewById(R.id.abbrechen).performClick();
        assertEquals(Activity.RESULT_CANCELED, shadowOf(a).getResultCode());
        assertEquals(NotizenWidget.AUSWAHL, NotizenWidget.modus(app, widget));
        assertEquals("n3", NotizenWidget.auswahl(app, widget));
    }

    @Test
    public void ohneNetzBleibtDieAuswahl() {
        NotizenWidget.einstellen(app, widget, NotizenWidget.AUSWAHL, 3, "n3,n1");
        server.offline = true;
        NotizenAuswahlActivity a = oeffnen(widget);
        assertEquals(View.VISIBLE, a.findViewById(R.id.meldung).getVisibility());
        a.findViewById(R.id.speichern).performClick();
        assertEquals("n3,n1", NotizenWidget.auswahl(app, widget));
    }

    @Test
    public void ohneWidgetSofortZu() {
        Intent i = new Intent(app, NotizenAuswahlActivity.class);
        NotizenAuswahlActivity a = Robolectric.buildActivity(NotizenAuswahlActivity.class, i).setup().get();
        assertTrue(a.isFinishing());
        assertEquals(Activity.RESULT_CANCELED, shadowOf(a).getResultCode());
    }
}
