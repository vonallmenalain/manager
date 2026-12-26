package app.alae.manager;

import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.appwidget.AppWidgetManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Shader;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.TextView;

import java.io.File;
import java.io.FileOutputStream;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.shadows.ShadowAppWidgetManager;

/**
 * Zeichnet die Widgets mit echter Android-Grafik als PNG nach app/build/widget/
 * (die CI legt sie als Artefakt ab). So sieht man jede Layout-Änderung ohne
 * Telefon. vorschau_*.png sind die Bilder für die Widget-Auswahl und gehören
 * nach res/drawable-nodpi.
 */
@RunWith(RobolectricTestRunner.class)
@Config(qualifiers = "w411dp-h891dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class BilderTest {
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
    public void bilder() throws Exception {
        String ordner = System.getProperty("widget.bild");
        if (ordner == null) return;
        File o = new File(ordner);
        o.mkdirs();

        int einkauf = widgets.createWidget(EinkaufWidget.class, R.layout.widget_einkauf);
        speichere(einkauf, 260, 280, new File(o, "einkauf-3x3.png"), true);
        speichere(einkauf, 200, 180, new File(o, "einkauf-klein.png"), true);
        speichere(einkauf, 250, 250, new File(o, "vorschau_einkauf.png"), false);
        Einkauf.abhaken(app, "e3");
        Abgleich.jetzt(app);
        speichere(einkauf, 260, 280, new File(o, "einkauf-rueckgaengig.png"), true);
        Einkauf.rueckgaengig(app);
        server.offline = true;
        Einkauf.hinzufuegen(app, "Brot");
        Abgleich.jetzt(app);
        speichere(einkauf, 260, 280, new File(o, "einkauf-offline.png"), true);
        server.offline = false;
        Abgleich.jetzt(app);

        int notizen = widgets.createWidget(NotizenWidget.class, R.layout.widget_notizen);
        speichere(notizen, 260, 280, new File(o, "notizen-3x3.png"), true);
        speichere(notizen, 260, 180, new File(o, "notizen-3x2.png"), true);
        speichere(notizen, 250, 180, new File(o, "vorschau_notizen.png"), false);

        int schnell = widgets.createWidget(SchnellNotizWidget.class, R.layout.widget_schnellnotiz);
        speichere(schnell, 180, 70, new File(o, "schnellnotiz-2x1.png"), true);
        speichere(schnell, 70, 70, new File(o, "schnellnotiz-1x1.png"), true);

        int ki = widgets.createWidget(KiWidget.class, R.layout.widget_ki);
        speichere(ki, 330, 180, new File(o, "ki-4x2.png"), true);
        speichere(ki, 250, 115, new File(o, "ki-klein.png"), true);
        KiWidget.setzeDirekt(app, true);
        speichere(ki, 300, 160, new File(o, "ki-direkt.png"), true);
        int sprache = widgets.createWidget(KiSpracheWidget.class, R.layout.widget_ki_sprache);
        speichere(sprache, 85, 100, new File(o, "ki-sprache-1x1.png"), true);

        Hilfe.vorbereiten(app, false);
        int fremd = widgets.createWidget(EinkaufWidget.class, R.layout.widget_einkauf);
        speichere(fremd, 260, 280, new File(o, "nicht-verbunden.png"), true);
    }

    /** Dasselbe im Dunkeln, und das Fenster zum Tippen. */
    @Test
    @Config(qualifiers = "w411dp-h891dp-night-xxhdpi")
    public void dunkel() throws Exception {
        String ordner = System.getProperty("widget.bild");
        if (ordner == null) return;
        File o = new File(ordner);
        o.mkdirs();
        int ki = widgets.createWidget(KiWidget.class, R.layout.widget_ki);
        speichere(ki, 330, 180, new File(o, "ki-4x2-dunkel.png"), true);
        fenster(new File(o, "ki-fenster-dunkel.png"));
    }

    @Test
    public void fenster() throws Exception {
        String ordner = System.getProperty("widget.bild");
        if (ordner == null) return;
        File o = new File(ordner);
        o.mkdirs();
        fenster(new File(o, "ki-fenster.png"));
    }

    private void fenster(File datei) throws Exception {
        KiActivity a = Robolectric.buildActivity(KiActivity.class, Oeffnen.ki(app, KiActivity.TEXT)).setup().get();
        ((EditText) a.findViewById(R.id.text)).setText("Leg diese Rechnung ab, zahlbar bis Ende Januar");
        ViewGroup dateien = a.findViewById(R.id.dateien);
        a.getLayoutInflater().inflate(R.layout.zeile_datei, dateien);
        ((TextView) dateien.findViewById(R.id.name)).setText("Rechnung Zahnarzt.pdf");
        View v = a.getWindow().getDecorView();
        float d = app.getResources().getDisplayMetrics().density;
        v.measure(View.MeasureSpec.makeMeasureSpec(Math.round(370 * d), View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(Math.round(800 * d), View.MeasureSpec.AT_MOST));
        v.layout(0, 0, v.getMeasuredWidth(), v.getMeasuredHeight());
        Bitmap bild = Bitmap.createBitmap(v.getWidth(), v.getHeight(), Bitmap.Config.ARGB_8888);
        v.draw(new Canvas(bild));
        try (FileOutputStream aus = new FileOutputStream(datei)) {
            bild.compress(Bitmap.CompressFormat.PNG, 100, aus);
        }
    }

    private void speichere(int id, int breiteDp, int hoeheDp, File datei, boolean mitHintergrund) throws Exception {
        View v = Hilfe.aufbauen(app, id, breiteDp, hoeheDp);
        float d = app.getResources().getDisplayMetrics().density;
        int rand = mitHintergrund ? Math.round(16 * d) : 0;
        Bitmap bild = Bitmap.createBitmap(v.getWidth() + 2 * rand, v.getHeight() + 2 * rand, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bild);
        if (mitHintergrund) {
            // etwas wie ein Hintergrundbild
            Paint p = new Paint();
            p.setShader(new LinearGradient(0, 0, bild.getWidth(), bild.getHeight(), 0xff2b4a6f, 0xff6a8caf, Shader.TileMode.CLAMP));
            c.drawRect(0, 0, bild.getWidth(), bild.getHeight(), p);
        }
        c.translate(rand, rand);
        v.draw(c);
        try (FileOutputStream aus = new FileOutputStream(datei)) {
            bild.compress(Bitmap.CompressFormat.PNG, 100, aus);
        }
    }
}
