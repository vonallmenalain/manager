package app.alae.manager;

import android.content.Context;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Die Widget-Routen der Manager-API (apps/api/src/routes/widget.ts).
 *
 * Nur {@link Transport} spricht mit dem Netz; die Tests setzen dort einen
 * eigenen ein.
 */
final class Api {
    private Api() {
    }

    /** Die Antwort des Servers: Status und Text. */
    static final class Antwort {
        final int status;
        final String text;

        Antwort(int status, String text) {
            this.status = status;
            this.text = text;
        }
    }

    interface Transport {
        Antwort senden(String methode, String adresse, String schluessel, String json) throws IOException;

        Antwort hochladen(String adresse, String schluessel, Formular formular) throws IOException;
    }

    /** Der Schlüssel fehlt oder gilt nicht mehr (im Manager getrennt). */
    static final class NichtVerbunden extends Exception {
        NichtVerbunden() {
            super("Nicht verbunden");
        }
    }

    /** Der Server will die Anfrage nicht (4xx) – nochmals schicken hilft nicht. */
    static final class Abgelehnt extends Exception {
        final int status;

        Abgelehnt(int status, String meldung) {
            super(meldung);
            this.status = status;
        }
    }

    static Transport transport = new HttpTransport();

    /**
     * Schickt eine Anfrage. Netz weg, Server überlastet oder nicht erreichbar:
     * {@link IOException} – später nochmals versuchen.
     */
    static JSONObject aufrufen(Context context, String methode, String pfad, JSONObject daten, boolean mitSchluessel)
            throws IOException, NichtVerbunden, Abgelehnt {
        String schluessel = mitSchluessel ? Verbindung.schluessel(context) : null;
        if (mitSchluessel && schluessel == null) throw new NichtVerbunden();
        return auswerten(transport.senden(methode, context.getString(R.string.api_url) + pfad, schluessel,
                daten == null ? null : daten.toString()), mitSchluessel);
    }

    /** Schickt eine Datei, bei Bildern mit den Fassungen für die KI ({@link KiBild}). */
    static JSONObject hochladen(Context context, String pfad, Formular formular)
            throws IOException, NichtVerbunden, Abgelehnt {
        String schluessel = Verbindung.schluessel(context);
        if (schluessel == null) throw new NichtVerbunden();
        return auswerten(transport.hochladen(context.getString(R.string.api_url) + pfad, schluessel, formular), true);
    }

    private static JSONObject auswerten(Antwort a, boolean mitSchluessel)
            throws IOException, NichtVerbunden, Abgelehnt {
        if (a.status == 401 && mitSchluessel) throw new NichtVerbunden();
        if (a.status == 429 || a.status >= 500) throw new IOException("Server antwortet mit " + a.status);
        if (a.status >= 400) throw new Abgelehnt(a.status, meldung(a.text));
        if (a.text == null || a.text.trim().isEmpty()) return new JSONObject();
        try {
            return new JSONObject(a.text);
        } catch (JSONException e) {
            throw new IOException("Unlesbare Antwort", e);
        }
    }

    /** Die Meldung aus einer Fehlerantwort der API ({"error":{"message":…}}). */
    static String meldung(String text) {
        try {
            return new JSONObject(text).getJSONObject("error").getString("message");
        } catch (JSONException | NullPointerException e) {
            return "Unbekannter Fehler";
        }
    }

    /** Das echte Netz: HttpURLConnection, JSON oder ein Formular hin, JSON zurück. */
    static final class HttpTransport implements Transport {
        @Override
        public Antwort senden(String methode, String adresse, String schluessel, String json) throws IOException {
            HttpURLConnection v = verbindung(methode, adresse, schluessel, 20_000);
            try {
                if (json != null) {
                    byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
                    v.setDoOutput(true);
                    v.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    v.setFixedLengthStreamingMode(bytes.length);
                    try (OutputStream aus = v.getOutputStream()) {
                        aus.write(bytes);
                    }
                }
                return antwort(v);
            } finally {
                v.disconnect();
            }
        }

        @Override
        public Antwort hochladen(String adresse, String schluessel, Formular formular) throws IOException {
            // Der Server prüft und speichert die Datei, bevor er antwortet.
            HttpURLConnection v = verbindung("POST", adresse, schluessel, 60_000);
            try {
                v.setDoOutput(true);
                v.setRequestProperty("Content-Type", formular.typ());
                v.setFixedLengthStreamingMode(formular.laenge());
                try (OutputStream aus = v.getOutputStream()) {
                    formular.schreiben(aus);
                }
                return antwort(v);
            } finally {
                v.disconnect();
            }
        }

        private static HttpURLConnection verbindung(String methode, String adresse, String schluessel, int warteMs)
                throws IOException {
            HttpURLConnection v = (HttpURLConnection) new URL(adresse).openConnection();
            v.setRequestMethod(methode);
            v.setConnectTimeout(15_000);
            v.setReadTimeout(warteMs);
            v.setUseCaches(false);
            v.setRequestProperty("Accept", "application/json");
            v.setRequestProperty("User-Agent", "ManagerWidget");
            if (schluessel != null) v.setRequestProperty("Authorization", "Bearer " + schluessel);
            return v;
        }

        private static Antwort antwort(HttpURLConnection v) throws IOException {
            int status = v.getResponseCode();
            InputStream ein = status >= 400 ? v.getErrorStream() : v.getInputStream();
            return new Antwort(status, ein == null ? "" : lesen(ein));
        }

        private static String lesen(InputStream ein) throws IOException {
            try (InputStream e = ein) {
                ByteArrayOutputStream puffer = new ByteArrayOutputStream();
                byte[] block = new byte[8192];
                int n;
                while ((n = e.read(block)) > 0) puffer.write(block, 0, n);
                return puffer.toString(StandardCharsets.UTF_8.name());
            }
        }
    }
}
