package app.alae.manager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.widget.TextView;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.util.ReflectionHelpers;

/**
 * Verbinden: Die Web-App gibt den Einmal-Code zurück, die App tauscht ihn
 * gegen ihren Schlüssel – aber nur, wenn sie selbst gefragt hat.
 */
@RunWith(RobolectricTestRunner.class)
@Config(qualifiers = "w411dp-h891dp-xxhdpi")
public class VerbindenTest {
    private Application app;
    private FesterServer server;

    @Before
    public void vorbereiten() {
        app = RuntimeEnvironment.getApplication();
        server = Hilfe.vorbereiten(app, false);
    }

    private VerbindenActivity antwort(String code, String state) {
        Uri.Builder adresse = Uri.parse("manager-widget://verbinden").buildUpon();
        if (code != null) adresse.appendQueryParameter("code", code);
        if (state != null) adresse.appendQueryParameter("state", state);
        Intent i = new Intent(Intent.ACTION_VIEW, adresse.build()).setClass(app, VerbindenActivity.class);
        return Robolectric.buildActivity(VerbindenActivity.class, i).setup().get();
    }

    private static String meldung(VerbindenActivity a) {
        return ((TextView) a.findViewById(R.id.meldung)).getText().toString();
    }

    @Test
    public void eigeneAnfrageVerbindetUndLaedtGleich() {
        int widget = shadowOf(AppWidgetManager.getInstance(app)).createWidget(EinkaufWidget.class, R.layout.widget_einkauf);
        String state = Verbindung.anfragen(app);
        VerbindenActivity a = antwort(FesterServer.CODE, state);
        assertTrue(Verbindung.verbunden(app));
        assertEquals(FesterServer.SCHLUESSEL, Verbindung.schluessel(app));
        assertTrue(server.letzte("POST /api/widget/verbinden").contains("\"code\":\"" + FesterServer.CODE + "\""));
        assertEquals(app.getString(R.string.verbunden_als, "Test"), meldung(a));
        // die Widgets stehen nicht leer da
        assertEquals("GET /api/widget/einkauf", server.letzte("GET"));
        assertEquals(8, Hilfe.zeilen(Hilfe.aufbauen(app, widget, 260, 400)).size());
    }

    @Test
    public void fremdeAnfrageWirdAbgelehnt() {
        String state = Verbindung.anfragen(app);
        VerbindenActivity a = antwort(FesterServer.CODE, "von-einer-fremden-seite");
        assertFalse(Verbindung.verbunden(app));
        assertNull(server.letzte("POST"));
        assertEquals(app.getString(R.string.verbinden_fremd), meldung(a));
        // die echte Anfrage gilt weiterhin
        antwort(FesterServer.CODE, state);
        assertTrue(Verbindung.verbunden(app));
    }

    @Test
    public void ohneAnfrageOderOhneCodeNichts() {
        antwort(FesterServer.CODE, null);
        String state = Verbindung.anfragen(app);
        antwort(null, state);
        assertFalse(Verbindung.verbunden(app));
        assertNull(server.letzte("POST"));
    }

    @Test
    public void eineAnfrageGiltNurEinmal() {
        String state = Verbindung.anfragen(app);
        assertTrue(Verbindung.anfrageEinloesen(app, state));
        assertFalse(Verbindung.anfrageEinloesen(app, state));
    }

    @Test
    public void abgelaufeneAnfrageGiltNicht() {
        String state = Verbindung.anfragen(app);
        Verbindung.speicher(app).edit().putLong("state_zeit", System.currentTimeMillis() - Verbindung.STATE_GUELTIG_MS - 1).commit();
        assertFalse(Verbindung.anfrageEinloesen(app, state));
    }

    @Test
    public void abgelaufenerCodeSagtWarum() {
        VerbindenActivity a = antwort("ein-code-der-nicht-mehr-gilt-123", Verbindung.anfragen(app));
        assertFalse(Verbindung.verbunden(app));
        assertEquals(app.getString(R.string.verbinden_fehler, "Der Code ist abgelaufen."), meldung(a));
    }

    @Test
    public void ohneNetz() {
        server.offline = true;
        VerbindenActivity a = antwort(FesterServer.CODE, Verbindung.anfragen(app));
        assertFalse(Verbindung.verbunden(app));
        assertEquals(app.getString(R.string.kein_netz), meldung(a));
    }

    @Test
    public void dieWebAppBekommtNurDenZufallswert() {
        String state = Verbindung.anfragen(app);
        assertTrue(state.matches("[A-Za-z0-9_-]{32}"));
        assertEquals("https://manager.alae.app/app/?widget-verbinden=" + state,
                Verbindung.verbindenAdresse(app, state).toString());
    }

    @Test
    public void geraeteNameWieImManager() {
        ReflectionHelpers.setStaticField(Build.class, "MANUFACTURER", "samsung");
        ReflectionHelpers.setStaticField(Build.class, "MODEL", "SM-S911B");
        assertEquals("Samsung SM-S911B", VerbindenActivity.geraeteName());
        ReflectionHelpers.setStaticField(Build.class, "MANUFACTURER", "Google");
        ReflectionHelpers.setStaticField(Build.class, "MODEL", "Pixel 8");
        assertEquals("Google Pixel 8", VerbindenActivity.geraeteName());
        ReflectionHelpers.setStaticField(Build.class, "MANUFACTURER", "OnePlus");
        ReflectionHelpers.setStaticField(Build.class, "MODEL", "OnePlus 12");
        assertEquals("OnePlus 12", VerbindenActivity.geraeteName());
    }
}
