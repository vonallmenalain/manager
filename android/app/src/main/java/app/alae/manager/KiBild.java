package app.alae.manager;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.graphics.PorterDuff;
import android.graphics.Rect;
import android.util.Log;
import android.util.Size;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.List;

/**
 * Bilder für den KI Assistenten verkleinern. Abgelegt wird immer das Original;
 * die KI sieht daneben eine Fassung in der Grösse, in der sie Bilder überhaupt
 * anschaut. Der Server hat bewusst keine Bildbibliothek.
 *
 * Dieselbe Rechnung wie in der Web-App (apps/web/src/lib/kiBilder.ts) – wer
 * hier etwas ändert, ändert es auch dort.
 */
final class KiBild {
    /** Die KI teilt ein Bild in Felder von 28 Pixeln und nimmt davon nur so viele. */
    private static final int FELD = 28;
    static final int MAX_KANTE = 2576;
    static final int MAX_FELDER = 4784;
    /** Breite, bei der die Schrift eines Handy-Screenshots gut lesbar bleibt. */
    private static final int LESBAR = 1200;
    /** In so viele Ausschnitte wird ein langer Screenshot höchstens geschnitten (KI_BILDER_JE_DATEI). */
    static final int MAX_STUECKE = 6;
    /** Darüber wird stärker komprimiert – ein Foto mit viel Struktur. */
    private static final int GROSS_BYTES = 1_000_000;

    private KiBild() {
    }

    /** Das ganze Bild in der Zielgrösse und welcher Teil davon gemeint ist. */
    static final class Ausschnitt {
        final Size ganz;
        final Rect teil;

        Ausschnitt(Size ganz, Rect teil) {
            this.ganz = ganz;
            this.teil = teil;
        }
    }

    private static boolean passt(int breite, int hoehe) {
        int quer = (breite + FELD - 1) / FELD;
        int hoch = (hoehe + FELD - 1) / FELD;
        return Math.max(quer, hoch) * FELD <= MAX_KANTE && (long) quer * hoch <= MAX_FELDER;
    }

    private static Size mal(int breite, int hoehe, double faktor) {
        return new Size(Math.max(1, (int) (breite * faktor)), Math.max(1, (int) (hoehe * faktor)));
    }

    /** Die grösste Fassung im selben Seitenverhältnis, die die KI noch ganz anschaut. */
    static Size passeEin(int breite, int hoehe) {
        if (passt(breite, hoehe)) return new Size(breite, hoehe);
        double klein = 0;
        double gross = 1;
        for (int i = 0; i < 24; i++) {
            double mitte = (klein + gross) / 2;
            Size s = mal(breite, hoehe, mitte);
            if (passt(s.getWidth(), s.getHeight())) klein = mitte;
            else gross = mitte;
        }
        return mal(breite, hoehe, klein);
    }

    /**
     * Ein langer Scroll-Screenshot wäre am Stück unlesbar klein. Er wird in
     * Stücke geteilt, die sich etwas überlappen, damit keine Zeile zerschnitten
     * ist. Leer: Dafür bräuchte es zu viele Stücke.
     */
    static List<Ausschnitt> schneide(int breite, int hoehe) {
        List<Ausschnitt> stuecke = new ArrayList<>();
        Size ganz = passeEin(breite, hoehe);
        int ziel = Math.min(breite, LESBAR);
        if (ganz.getWidth() >= 0.7 * ziel) {
            stuecke.add(new Ausschnitt(ganz, new Rect(0, 0, ganz.getWidth(), ganz.getHeight())));
            return stuecke;
        }
        int hoch = (int) ((long) hoehe * ziel / breite);
        int schritt = (int) (MAX_KANTE * 0.94);
        int anzahl = (hoch - MAX_KANTE + schritt - 1) / schritt + 1;
        if (anzahl > MAX_STUECKE) return stuecke;
        for (int nr = 0; nr < anzahl; nr++) {
            int oben = Math.min(nr * schritt, hoch - MAX_KANTE);
            stuecke.add(new Ausschnitt(new Size(ziel, hoch), new Rect(0, oben, ziel, oben + MAX_KANTE)));
        }
        return stuecke;
    }

    /**
     * Die Fassungen eines Bildes als JPEG. Leer, wenn Android es nicht öffnen
     * kann oder es zu lang ist – ablegen lässt es sich trotzdem, nur lesen kann
     * es die KI dann nicht.
     */
    static List<byte[]> fassungen(File datei) {
        List<byte[]> bilder = new ArrayList<>();
        try {
            ByteBuffer inhalt = einblenden(datei);
            Size s = groesse(inhalt);
            for (Ausschnitt a : schneide(s.getWidth(), s.getHeight())) bilder.add(zeichne(inhalt, a));
        } catch (IOException | RuntimeException | OutOfMemoryError e) {
            Log.w("Manager", "Bild nicht umgewandelt: " + e.getMessage());
            bilder.clear();
        }
        return bilder;
    }

    /** Die Datei, ohne sie ganz in den Arbeitsspeicher zu laden: Für jeden Ausschnitt wird sie neu gelesen. */
    private static ByteBuffer einblenden(File datei) throws IOException {
        try (FileChannel kanal = FileChannel.open(datei.toPath(), StandardOpenOption.READ)) {
            return kanal.map(FileChannel.MapMode.READ_ONLY, 0, kanal.size());
        }
    }

    /** Wie das Bild aufrecht aussieht: Die Drehung aus der Kamera ist schon eingerechnet. */
    private static Size groesse(ByteBuffer inhalt) throws IOException {
        Size[] s = new Size[1];
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(inhalt.duplicate()), (dekoder, info, quelle) -> {
            s[0] = info.getSize();
            // Nur die Masse zählen – das Bild selbst so klein wie möglich.
            dekoder.setTargetSize(1, 1);
        }).recycle();
        return s[0];
    }

    private static byte[] zeichne(ByteBuffer inhalt, Ausschnitt a) throws IOException {
        Bitmap bild = ImageDecoder.decodeBitmap(ImageDecoder.createSource(inhalt.duplicate()), (dekoder, info, quelle) -> {
            dekoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            dekoder.setMutableRequired(true);
            dekoder.setTargetSize(a.ganz.getWidth(), a.ganz.getHeight());
            dekoder.setCrop(a.teil);
        });
        try {
            // Durchsichtiges würde in einem JPEG schwarz.
            new Canvas(bild).drawColor(Color.WHITE, PorterDuff.Mode.DST_OVER);
            byte[] jpeg = alsJpeg(bild, 90);
            return jpeg.length > GROSS_BYTES ? alsJpeg(bild, 75) : jpeg;
        } finally {
            bild.recycle();
        }
    }

    private static byte[] alsJpeg(Bitmap bild, int qualitaet) {
        ByteArrayOutputStream aus = new ByteArrayOutputStream();
        bild.compress(Bitmap.CompressFormat.JPEG, qualitaet, aus);
        return aus.toByteArray();
    }
}
