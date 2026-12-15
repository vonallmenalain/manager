package app.alae.manager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.app.Application;
import android.content.Intent;
import android.net.Uri;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;

/**
 * Die App starten – vom Symbol, aus dem Widget und zum Verbinden. Die
 * Paketverwaltung ist dabei so streng wie auf dem Telefon
 * ({@link StrengerePaketverwaltung}).
 */
@RunWith(RobolectricTestRunner.class)
@Config(qualifiers = "w411dp-h891dp-xxhdpi", shadows = StrengerePaketverwaltung.class)
public class StartTest {
    private Application app;

    @Before
    public void vorbereiten() {
        app = RuntimeEnvironment.getApplication();
        Hilfe.vorbereiten(app, true);
    }

    private static Intent vomSymbol(Application app) {
        return new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                .setClass(app, StartActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    private Uri starten(Intent intent) {
        ActivityController<StartActivity> a = Robolectric.buildActivity(StartActivity.class, intent).setup();
        Uri adresse = a.get().getLaunchingUrl();
        a.pause().stop().destroy();
        return adresse;
    }

    @Test
    public void vomSymbolDerManager() {
        assertEquals("https://manager.alae.app/app/", starten(vomSymbol(app)).toString());
    }

    @Test
    public void vomSymbolOhneVerbindungGleichVerbinden() {
        Hilfe.vorbereiten(app, false);
        Uri adresse = starten(vomSymbol(app));
        String state = adresse.getQueryParameter("widget-verbinden");
        assertEquals("https://manager.alae.app/app/?widget-verbinden=" + state, adresse.toString());
        assertTrue(Verbindung.anfrageEinloesen(app, state));
    }

    @Test
    public void verbindenImWidgetFragtNeu() {
        Intent i = new Intent(StartActivity.AKTION_VERBINDEN).setClass(app, StartActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Uri adresse = starten(i);
        assertTrue(Verbindung.anfrageEinloesen(app, adresse.getQueryParameter("widget-verbinden")));
    }

    @Test
    public void ausDemWidgetDieSeite() {
        Intent i = Oeffnen.seite(app, "notizen?notiz=n2");
        assertEquals("https://manager.alae.app/app/notizen?notiz=n2", starten(i).toString());
    }

    @Test
    public void qualitaetsmeldungVonChromeLaesstDieAppLeben() {
        ActivityController<StartActivity> a = Robolectric.buildActivity(StartActivity.class, vomSymbol(app)).setup();
        android.os.Bundle grund = new android.os.Bundle();
        grund.putString("crash_reason", "Digital Asset Links nicht bestätigt");
        a.get().getCustomTabsCallback().extraCallbackWithResult("quality_enforcement.crash", grund);
        a.pause().stop().destroy();
    }
}
