package app.alae.manager;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Dateien hochladen wie ein Formular im Browser (multipart/form-data).
 *
 * Die Länge steht vorher fest: So geht die Datei direkt vom Speicher ins Netz,
 * ohne ganz im Arbeitsspeicher zu liegen.
 */
final class Formular {
    private static final class Teil {
        final byte[] kopf;
        /** Eines von beiden. */
        final File datei;
        final byte[] daten;

        Teil(byte[] kopf, File datei, byte[] daten) {
            this.kopf = kopf;
            this.datei = datei;
            this.daten = daten;
        }
    }

    private static final byte[] UMBRUCH = "\r\n".getBytes(StandardCharsets.US_ASCII);

    private final String grenze = "manager-" + UUID.randomUUID();
    private final List<Teil> teile = new ArrayList<>();

    Formular datei(String feld, String name, String typ, File datei) {
        teile.add(new Teil(kopf(feld, name, typ), datei, null));
        return this;
    }

    Formular daten(String feld, String name, String typ, byte[] daten) {
        teile.add(new Teil(kopf(feld, name, typ), null, daten));
        return this;
    }

    private byte[] kopf(String feld, String name, String typ) {
        return ("--" + grenze + "\r\nContent-Disposition: form-data; name=\"" + feld + "\"; filename=\"" + sicher(name)
                + "\"\r\nContent-Type: " + typ + "\r\n\r\n").getBytes(StandardCharsets.UTF_8);
    }

    /** Anführungszeichen und Umbrüche im Namen beendeten sonst die Zeile. */
    static String sicher(String name) {
        return name.replace('"', '\'').replace('\r', ' ').replace('\n', ' ');
    }

    private byte[] schluss() {
        return ("--" + grenze + "--\r\n").getBytes(StandardCharsets.US_ASCII);
    }

    String typ() {
        return "multipart/form-data; boundary=" + grenze;
    }

    long laenge() {
        long summe = schluss().length;
        for (Teil t : teile) {
            summe += t.kopf.length + UMBRUCH.length + (t.datei != null ? t.datei.length() : t.daten.length);
        }
        return summe;
    }

    void schreiben(OutputStream aus) throws IOException {
        for (Teil t : teile) {
            aus.write(t.kopf);
            if (t.datei != null) Files.copy(t.datei.toPath(), aus);
            else aus.write(t.daten);
            aus.write(UMBRUCH);
        }
        aus.write(schluss());
    }
}
