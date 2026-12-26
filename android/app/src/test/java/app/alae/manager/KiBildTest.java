package app.alae.manager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.app.Application;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.util.Size;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.GraphicsMode;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.List;

/** Bilder für die KI: dieselben Grenzen wie in der Web-App (kiBilder.test.ts). */
@RunWith(RobolectricTestRunner.class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class KiBildTest {
    private static void passt(Size s) {
        int quer = (s.getWidth() + 27) / 28;
        int hoch = (s.getHeight() + 27) / 28;
        assertTrue(Math.max(quer, hoch) * 28 <= KiBild.MAX_KANTE);
        assertTrue(quer * hoch <= KiBild.MAX_FELDER);
    }

    @Test
    public void kleinesBleibtGrossesSchrumpft() {
        assertEquals(new Size(800, 600), KiBild.passeEin(800, 600));
        Size foto = KiBild.passeEin(4000, 3000);
        passt(foto);
        assertTrue(foto.getWidth() > 2000);
        assertEquals(4 / 3.0, (double) foto.getWidth() / foto.getHeight(), 0.01);
    }

    @Test
    public void langerScreenshotInStuecken() {
        assertEquals(1, KiBild.schneide(1080, 2400).size());
        List<KiBild.Ausschnitt> stuecke = KiBild.schneide(1080, 9000);
        assertEquals(4, stuecke.size());
        int unten = 0;
        for (KiBild.Ausschnitt a : stuecke) {
            passt(new Size(a.teil.width(), a.teil.height()));
            assertTrue("Lücke", a.teil.top <= unten);
            unten = a.teil.bottom;
        }
        assertEquals(9000, unten);
        assertTrue(KiBild.schneide(1080, 40_000).isEmpty());
    }

    private static File bild(int breite, int hoehe) throws IOException {
        Application app = RuntimeEnvironment.getApplication();
        Bitmap b = Bitmap.createBitmap(breite, hoehe, Bitmap.Config.ARGB_8888);
        Paint rot = new Paint();
        rot.setColor(Color.RED);
        // oben durchsichtig, unten rot
        new Canvas(b).drawRect(0, hoehe / 2f, breite, hoehe, rot);
        File datei = new File(app.getCacheDir(), "bild.png");
        try (FileOutputStream aus = new FileOutputStream(datei)) {
            b.compress(Bitmap.CompressFormat.PNG, 100, aus);
        }
        return datei;
    }

    @Test
    public void wirdEinKleineresJpegAufWeiss() throws Exception {
        List<byte[]> bilder = KiBild.fassungen(bild(3000, 2000));
        assertEquals(1, bilder.size());
        byte[] jpeg = bilder.get(0);
        assertEquals((byte) 0xff, jpeg[0]);
        assertEquals((byte) 0xd8, jpeg[1]);
        Bitmap b = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
        assertEquals(KiBild.passeEin(3000, 2000), new Size(b.getWidth(), b.getHeight()));
        assertTrue(Color.green(b.getPixel(50, 50)) > 240);
        assertTrue(Color.green(b.getPixel(50, b.getHeight() - 50)) < 20);
        assertTrue(Color.red(b.getPixel(50, b.getHeight() - 50)) > 240);
    }

    @Test
    public void zerschneidetDasBildWirklich() throws Exception {
        List<byte[]> bilder = KiBild.fassungen(bild(600, 6000));
        assertEquals(3, bilder.size());
        Bitmap erstes = BitmapFactory.decodeByteArray(bilder.get(0), 0, bilder.get(0).length);
        Bitmap letztes = BitmapFactory.decodeByteArray(bilder.get(2), 0, bilder.get(2).length);
        assertEquals(new Size(600, KiBild.MAX_KANTE), new Size(erstes.getWidth(), erstes.getHeight()));
        assertTrue(Color.green(erstes.getPixel(300, 1000)) > 240);
        assertTrue(Color.green(letztes.getPixel(300, 1000)) < 20);
    }

    @Test
    public void wasKeinBildIstBleibtOhneFassung() throws Exception {
        File datei = new File(RuntimeEnvironment.getApplication().getCacheDir(), "kaputt.jpg");
        try (FileOutputStream aus = new FileOutputStream(datei)) {
            aus.write(new byte[] {1, 2, 3});
        }
        assertTrue(KiBild.fassungen(datei).isEmpty());
    }
}
