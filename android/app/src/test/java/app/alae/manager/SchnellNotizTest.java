package app.alae.manager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.view.View;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAppWidgetManager;

/** Das Widget «Neue Notiz»: ein Knopf, der das Eingabefenster öffnet. */
@RunWith(RobolectricTestRunner.class)
@Config(qualifiers = "w411dp-h891dp-xxhdpi")
public class SchnellNotizTest {
    private Application app;
    private ShadowAppWidgetManager widgets;
    private FesterServer server;

    @Before
    public void vorbereiten() {
        app = RuntimeEnvironment.getApplication();
        widgets = shadowOf(AppWidgetManager.getInstance(app));
        server = Hilfe.vorbereiten(app, true);
    }

    @Test
    public void oeffnetDieEingabeOhneNetz() {
        int id = widgets.createWidget(SchnellNotizWidget.class, R.layout.widget_schnellnotiz);
        assertTrue(server.anfragen.isEmpty());
        assertTrue(widgets.getViewFor(id).findViewById(R.id.knopf).performClick());
        Intent start = shadowOf(app).getNextStartedActivity();
        assertEquals(EingabeActivity.class.getName(), start.getComponent().getClassName());
        assertEquals(EingabeActivity.NOTIZ, start.getStringExtra(EingabeActivity.EXTRA_ART));
    }

    @Test
    public void schmalNurDerStift() {
        int id = widgets.createWidget(SchnellNotizWidget.class, R.layout.widget_schnellnotiz);
        View breit = Hilfe.aufbauen(app, id, 180, 60);
        assertEquals(View.VISIBLE, breit.findViewById(R.id.knopf_text).getVisibility());
        View schmal = Hilfe.aufbauen(app, id, 70, 60);
        assertEquals(View.GONE, schmal.findViewById(R.id.knopf_text).getVisibility());
        assertFalse(SchnellNotizWidget.kompakt(0));
    }
}
