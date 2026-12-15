package app.alae.manager;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Was im Widget getippt wurde und noch zum Server muss – der Reihe nach.
 *
 * Im Laden ist das Netz oft weg. Abhaken und Neues eintragen geht trotzdem:
 * Das Widget zeigt sofort, was man getan hat, und die Aufträge warten hier,
 * bis {@link Abgleich} sie loswird (spätestens, sobald wieder Netz da ist:
 * {@link AbgleichJob}).
 *
 * Arten:
 * <ul>
 *   <li>{@code eintrag}: neuer Eintrag (id, text) – die Kennung vergibt das
 *       Telefon, so steht er auch bei einer Wiederholung nur einmal da.</li>
 *   <li>{@code erledigt}: abhaken oder zurückholen (id, wert, text, abteilung).</li>
 *   <li>{@code notiz}: neue Notiz (id, titel, text, geteilt).</li>
 * </ul>
 */
final class Warteschlange {
    private static final String SPEICHER = "warteschlange";
    private static final String AUFTRAEGE = "auftraege";
    private static final String TAG = "Manager";

    static final String EINTRAG = "eintrag";
    static final String ERLEDIGT = "erledigt";
    static final String NOTIZ = "notiz";

    private Warteschlange() {
    }

    private static SharedPreferences speicher(Context context) {
        return context.getSharedPreferences(SPEICHER, Context.MODE_PRIVATE);
    }

    static synchronized List<JSONObject> alle(Context context) {
        List<JSONObject> liste = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(speicher(context).getString(AUFTRAEGE, "[]"));
            for (int i = 0; i < a.length(); i++) liste.add(a.getJSONObject(i));
        } catch (JSONException e) {
            Log.w(TAG, "Warteschlange unlesbar – verworfen", e);
        }
        return liste;
    }

    // commit statt apply: Nach dem Empfänger kann Android den Prozess sofort beenden –
    // ein Auftrag, der erst im Hintergrund geschrieben würde, ginge dann verloren.
    @SuppressLint("ApplySharedPref")
    private static void schreiben(Context context, List<JSONObject> liste) {
        JSONArray a = new JSONArray();
        for (JSONObject o : liste) a.put(o);
        speicher(context).edit().putString(AUFTRAEGE, a.toString()).commit();
    }

    static synchronized int anzahl(Context context) {
        return alle(context).size();
    }

    static synchronized void anhaengen(Context context, JSONObject auftrag) {
        List<JSONObject> liste = alle(context);
        try {
            auftrag.put("nr", UUID.randomUUID().toString());
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        liste.add(auftrag);
        schreiben(context, liste);
    }

    /** Nimmt den ersten Auftrag dieser Art für diese Kennung heraus – falls er noch wartet. */
    static synchronized JSONObject herausnehmen(Context context, String art, String id) {
        List<JSONObject> liste = alle(context);
        for (int i = 0; i < liste.size(); i++) {
            JSONObject o = liste.get(i);
            if (art.equals(o.optString("art")) && id.equals(o.optString("id"))) {
                liste.remove(i);
                schreiben(context, liste);
                return o;
            }
        }
        return null;
    }

    private static synchronized void erledigt(Context context, String nr) {
        List<JSONObject> liste = alle(context);
        for (int i = 0; i < liste.size(); i++) {
            if (nr.equals(liste.get(i).optString("nr"))) {
                liste.remove(i);
                schreiben(context, liste);
                return;
            }
        }
    }

    private static synchronized JSONObject erster(Context context) {
        List<JSONObject> liste = alle(context);
        return liste.isEmpty() ? null : liste.get(0);
    }

    /**
     * Schickt alles ab, der Reihe nach. Beim ersten Netzfehler ist Schluss –
     * der Rest bleibt liegen, die Reihenfolge bleibt erhalten. Was der Server
     * ablehnt (gelöscht, ungültig), fällt weg: Nochmals schicken hälfe nicht.
     */
    static void senden(Context context) throws IOException, Api.NichtVerbunden {
        JSONObject auftrag;
        while ((auftrag = erster(context)) != null) {
            try {
                ausfuehren(context, auftrag);
                Einkauf.uebertragen(context, auftrag);
            } catch (Api.Abgelehnt e) {
                Log.w(TAG, "Der Server lehnt ab (" + e.status + "): " + e.getMessage());
            } catch (JSONException e) {
                Log.w(TAG, "Auftrag unlesbar – verworfen", e);
            }
            erledigt(context, auftrag.optString("nr"));
        }
    }

    private static void ausfuehren(Context context, JSONObject a)
            throws IOException, Api.NichtVerbunden, Api.Abgelehnt, JSONException {
        String art = a.getString("art");
        switch (art) {
            case EINTRAG:
                Api.aufrufen(context, "POST", "/api/widget/einkauf",
                        new JSONObject().put("id", a.getString("id")).put("text", a.getString("text")), true);
                break;
            case ERLEDIGT:
                Api.aufrufen(context, "PATCH", "/api/widget/einkauf/" + Uri.encode(a.getString("id")),
                        new JSONObject().put("erledigt", a.getBoolean("wert")), true);
                break;
            case NOTIZ:
                Api.aufrufen(context, "POST", "/api/widget/notizen",
                        new JSONObject()
                                .put("id", a.getString("id"))
                                .put("titel", a.optString("titel"))
                                .put("text", a.optString("text"))
                                .put("geteilt", a.optBoolean("geteilt")),
                        true);
                break;
            default:
                Log.w(TAG, "Unbekannter Auftrag: " + art);
        }
    }
}
