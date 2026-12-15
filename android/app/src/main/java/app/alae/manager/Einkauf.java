package app.alae.manager;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Die Einkaufsliste im Widget: der letzte Stand vom Server und darüber, was
 * noch in der {@link Warteschlange} liegt.
 *
 * Abgehakt verschwindet sofort, Neues steht sofort da (mit Uhr, bis es
 * übertragen ist) – auch ohne Netz. Was angezeigt wird, ist deshalb nie der
 * Stand vom Server allein, sondern immer {@link #zeilen}: Stand plus Aufträge.
 */
final class Einkauf {
    static final String SPEICHER = "einkauf";
    private static final String LISTE = "liste";
    private static final String GELADEN = "geladen";
    private static final String ZULETZT = "zuletzt";
    private static final String TAG = "Manager";
    /** So lange bietet das Widget „Rückgängig" an. */
    static final long RUECKGAENGIG_MS = 2L * 60 * 1000;

    private Einkauf() {
    }

    /** Eine Zeile im Widget: Überschrift einer Abteilung oder ein Eintrag. */
    static final class Zeile {
        final boolean ueberschrift;
        final String id;
        final String text;
        final String abteilung;
        /** Noch nicht beim Server. */
        final boolean wartet;

        Zeile(boolean ueberschrift, String id, String text, String abteilung, boolean wartet) {
            this.ueberschrift = ueberschrift;
            this.id = id;
            this.text = text;
            this.abteilung = abteilung;
            this.wartet = wartet;
        }
    }

    private static final class Posten {
        final String id;
        final String text;
        final boolean wartet;

        Posten(String id, String text, boolean wartet) {
            this.id = id;
            this.text = text;
            this.wartet = wartet;
        }
    }

    static SharedPreferences speicher(Context context) {
        return context.getSharedPreferences(SPEICHER, Context.MODE_PRIVATE);
    }

    /** Wann zuletzt vom Server geladen (0: noch nie). */
    static long geladenUm(Context context) {
        return speicher(context).getLong(GELADEN, 0);
    }

    /** Der frische Stand vom Server ({"abteilungen":[{name, eintraege:[{id,text}]}]}). */
    static synchronized void geladen(Context context, JSONObject antwort) {
        JSONArray abteilungen = antwort.optJSONArray("abteilungen");
        speicher(context).edit()
                .putString(LISTE, (abteilungen == null ? new JSONArray() : abteilungen).toString())
                .putLong(GELADEN, System.currentTimeMillis())
                .apply();
    }

    private static Map<String, List<Posten>> stand(Context context) {
        Map<String, List<Posten>> gruppen = new LinkedHashMap<>();
        try {
            JSONArray a = new JSONArray(speicher(context).getString(LISTE, "[]"));
            for (int i = 0; i < a.length(); i++) {
                JSONObject g = a.getJSONObject(i);
                List<Posten> posten = new ArrayList<>();
                JSONArray e = g.getJSONArray("eintraege");
                for (int j = 0; j < e.length(); j++) {
                    JSONObject o = e.getJSONObject(j);
                    posten.add(new Posten(o.getString("id"), o.getString("text"), false));
                }
                gruppen.put(g.getString("name"), posten);
            }
        } catch (JSONException e) {
            Log.w(TAG, "Gespeicherte Einkaufsliste unlesbar", e);
        }
        return gruppen;
    }

    private static void schreiben(Context context, Map<String, List<Posten>> gruppen) {
        JSONArray a = new JSONArray();
        try {
            for (Map.Entry<String, List<Posten>> g : gruppen.entrySet()) {
                if (g.getValue().isEmpty()) continue;
                JSONArray e = new JSONArray();
                for (Posten p : g.getValue()) e.put(new JSONObject().put("id", p.id).put("text", p.text));
                a.put(new JSONObject().put("name", g.getKey()).put("eintraege", e));
            }
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        speicher(context).edit().putString(LISTE, a.toString()).apply();
    }

    private static void entfernen(Map<String, List<Posten>> gruppen, String id) {
        for (List<Posten> posten : gruppen.values()) posten.removeIf(p -> p.id.equals(id));
    }

    private static void einfuegen(Map<String, List<Posten>> gruppen, String abteilung, Posten neu) {
        for (List<Posten> posten : gruppen.values()) {
            for (Posten p : posten) if (p.id.equals(neu.id)) return;
        }
        List<Posten> posten = gruppen.get(abteilung);
        if (posten == null) {
            posten = new ArrayList<>();
            gruppen.put(abteilung, posten);
        }
        posten.add(neu);
    }

    /** Was das Widget zeigt: der Stand, darüber die wartenden Aufträge. */
    static synchronized List<Zeile> zeilen(Context context) {
        Map<String, List<Posten>> gruppen = stand(context);
        String neu = context.getString(R.string.noch_nicht_uebertragen);
        for (JSONObject a : Warteschlange.alle(context)) {
            String art = a.optString("art");
            String id = a.optString("id");
            if (Warteschlange.ERLEDIGT.equals(art)) {
                if (a.optBoolean("wert")) entfernen(gruppen, id);
                else einfuegen(gruppen, abteilung(context, a), new Posten(id, a.optString("text"), true));
            } else if (Warteschlange.EINTRAG.equals(art)) {
                einfuegen(gruppen, neu, new Posten(id, a.optString("text"), true));
            }
        }
        List<Zeile> zeilen = new ArrayList<>();
        for (Map.Entry<String, List<Posten>> g : gruppen.entrySet()) {
            if (g.getValue().isEmpty()) continue;
            zeilen.add(new Zeile(true, null, g.getKey(), g.getKey(), false));
            for (Posten p : g.getValue()) zeilen.add(new Zeile(false, p.id, p.text, g.getKey(), p.wartet));
        }
        return zeilen;
    }

    /** Die Abteilung, aus der ein Eintrag abgehakt wurde – dorthin kommt er zurück. */
    private static String abteilung(Context context, JSONObject auftrag) {
        String name = auftrag.optString("abteilung");
        return name.isEmpty() ? context.getString(R.string.neu_gruppe) : name;
    }

    static int offen(List<Zeile> zeilen) {
        int n = 0;
        for (Zeile z : zeilen) if (!z.ueberschrift) n++;
        return n;
    }

    /** Neuer Eintrag – steht sofort im Widget, geht mit dem nächsten Abgleich raus. */
    static void hinzufuegen(Context context, String text) {
        try {
            Warteschlange.anhaengen(context, new JSONObject()
                    .put("art", Warteschlange.EINTRAG)
                    .put("id", UUID.randomUUID().toString())
                    .put("text", text));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Abhaken: verschwindet sofort; „Rückgängig" holt ihn zurück. */
    static synchronized void abhaken(Context context, String id) {
        Zeile zeile = null;
        for (Zeile z : zeilen(context)) if (!z.ueberschrift && z.id.equals(id)) zeile = z;
        if (zeile == null) return;
        try {
            speicher(context).edit().putString(ZULETZT, new JSONObject()
                    .put("id", id).put("text", zeile.text).put("abteilung", zeile.abteilung)
                    .put("zeit", System.currentTimeMillis()).toString()).apply();
            // Noch gar nicht übertragen? Dann gibt es nichts abzuhaken – nur nichts zu schicken.
            if (Warteschlange.herausnehmen(context, Warteschlange.EINTRAG, id) != null) return;
            // Eben zurückgeholt und nochmals abgehakt: Beides hebt sich auf.
            if (Warteschlange.herausnehmen(context, Warteschlange.ERLEDIGT, id) != null) return;
            Warteschlange.anhaengen(context, new JSONObject()
                    .put("art", Warteschlange.ERLEDIGT).put("id", id).put("wert", true)
                    .put("text", zeile.text).put("abteilung", zeile.abteilung));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Der zuletzt abgehakte Eintrag, solange „Rückgängig" gilt – sonst null. */
    static JSONObject zuletzt(Context context) {
        String text = speicher(context).getString(ZULETZT, null);
        if (text == null) return null;
        try {
            JSONObject o = new JSONObject(text);
            return System.currentTimeMillis() - o.getLong("zeit") < RUECKGAENGIG_MS ? o : null;
        } catch (JSONException e) {
            return null;
        }
    }

    /** Holt den zuletzt abgehakten Eintrag zurück. */
    static synchronized void rueckgaengig(Context context) {
        JSONObject z = zuletzt(context);
        speicher(context).edit().remove(ZULETZT).apply();
        if (z == null) return;
        String id = z.optString("id");
        try {
            if (Warteschlange.herausnehmen(context, Warteschlange.ERLEDIGT, id) != null) return;
            Warteschlange.anhaengen(context, new JSONObject()
                    .put("art", Warteschlange.ERLEDIGT).put("id", id).put("wert", false)
                    .put("text", z.optString("text")).put("abteilung", z.optString("abteilung")));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * Ein Auftrag ist beim Server angekommen: im gespeicherten Stand
     * nachführen. Sonst stünde ein Abgehakter wieder da, wenn danach das
     * Laden der Liste scheitert.
     */
    static synchronized void uebertragen(Context context, JSONObject auftrag) {
        String art = auftrag.optString("art");
        String id = auftrag.optString("id");
        Map<String, List<Posten>> gruppen = stand(context);
        if (Warteschlange.ERLEDIGT.equals(art)) {
            if (auftrag.optBoolean("wert")) entfernen(gruppen, id);
            else einfuegen(gruppen, abteilung(context, auftrag), new Posten(id, auftrag.optString("text"), false));
        } else if (Warteschlange.EINTRAG.equals(art)) {
            // Bis die Liste neu geladen ist und der Server ihn einsortiert hat.
            einfuegen(gruppen, context.getString(R.string.neu_gruppe), new Posten(id, auftrag.optString("text"), false));
        } else {
            return;
        }
        schreiben(context, gruppen);
    }
}
