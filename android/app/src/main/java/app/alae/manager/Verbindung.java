package app.alae.manager;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.Base64;

import java.security.MessageDigest;
import java.security.SecureRandom;

/**
 * Die Verbindung der Widgets mit dem Manager: der Schlüssel, mit dem sie die
 * API fragen dürfen (nur /api/widget/*), und das Verbinden selbst.
 *
 * Verbinden geht so:
 * <ol>
 *   <li>Die App öffnet die Web-App mit {@code ?widget-verbinden=<state>}
 *       ({@link StartActivity}). Den Zufallswert kennt nur diese App.</li>
 *   <li>Die Web-App (angemeldet) holt einen Einmal-Code und schickt beides
 *       zurück: {@code intent://verbinden?code=…&state=…} ({@link VerbindenActivity}).</li>
 *   <li>Passt der Zufallswert, tauscht die App den Code gegen ihren Schlüssel.</li>
 * </ol>
 * Ohne den Zufallswert könnte jede Webseite der App einen fremden Code
 * unterschieben – dann landeten neue Notizen im Konto eines anderen.
 */
final class Verbindung {
    static final String SPEICHER = "verbindung";
    private static final String SCHLUESSEL = "schluessel";
    private static final String NAME = "name";
    private static final String STATE = "state";
    private static final String STATE_ZEIT = "state_zeit";
    /** So lange gilt eine Anfrage – genug, um sich unterwegs noch anzumelden. */
    static final long STATE_GUELTIG_MS = 30L * 60 * 1000;

    private Verbindung() {
    }

    static SharedPreferences speicher(Context context) {
        return context.getSharedPreferences(SPEICHER, Context.MODE_PRIVATE);
    }

    static String schluessel(Context context) {
        return speicher(context).getString(SCHLUESSEL, null);
    }

    static boolean verbunden(Context context) {
        return schluessel(context) != null;
    }

    /** Wessen Konto (Name aus dem Manager), leer wenn unbekannt. */
    static String name(Context context) {
        return speicher(context).getString(NAME, "");
    }

    static void speichern(Context context, String schluessel, String name) {
        speicher(context).edit().putString(SCHLUESSEL, schluessel).putString(NAME, name).apply();
    }

    /** Der Server kennt den Schlüssel nicht mehr (im Manager getrennt). */
    static void trennen(Context context) {
        speicher(context).edit().remove(SCHLUESSEL).remove(NAME).apply();
    }

    /** Eine neue Anfrage: der Zufallswert, den nur die Web-App zurückgeben kann. */
    static String anfragen(Context context) {
        byte[] zufall = new byte[24];
        new SecureRandom().nextBytes(zufall);
        String state = Base64.encodeToString(zufall, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        speicher(context).edit().putString(STATE, state).putLong(STATE_ZEIT, System.currentTimeMillis()).apply();
        return state;
    }

    /**
     * Gehört die Antwort zu unserer Anfrage? Gilt nur einmal. Ein falscher
     * Wert verbraucht die echte Anfrage nicht – sonst liesse sie sich von
     * aussen jederzeit wegschiessen.
     */
    static boolean anfrageEinloesen(Context context, String state) {
        SharedPreferences s = speicher(context);
        String erwartet = s.getString(STATE, null);
        long zeit = s.getLong(STATE_ZEIT, 0);
        if (erwartet == null || state == null) return false;
        if (!MessageDigest.isEqual(erwartet.getBytes(), state.getBytes())) return false;
        s.edit().remove(STATE).remove(STATE_ZEIT).apply();
        return System.currentTimeMillis() - zeit < STATE_GUELTIG_MS;
    }

    /** Die Seite der Web-App, die das Verbinden anbietet. */
    static Uri verbindenAdresse(Context context, String state) {
        return Uri.parse(context.getString(R.string.web_url)).buildUpon()
                .appendQueryParameter("widget-verbinden", state)
                .build();
    }
}
