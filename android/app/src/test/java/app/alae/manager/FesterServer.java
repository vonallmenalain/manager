package app.alae.manager;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/**
 * Ein Manager-Server zum Anfassen: kennt die Widget-Routen, merkt sich jede
 * Anfrage und lässt sich offline schalten. Statt des Netzes in {@link Api#transport}.
 */
final class FesterServer implements Api.Transport {
    static final String SCHLUESSEL = "schluessel-aus-dem-test-0123456789";
    static final String CODE = "code-aus-dem-test-0123456789";

    boolean offline;
    final List<String> anfragen = new ArrayList<>();
    /** Die offenen Einträge: [Abteilung, Kennung, Text]. */
    final List<String[]> einkauf = new ArrayList<>();
    final JSONArray notizen = new JSONArray();
    /** Die Kennung, unter der ein Auftrag an den KI Assistenten beim Server liegt. */
    static final String AUFTRAG = "auftrag-aus-dem-test-0123456789";
    /** Was hochgeladen wurde, so wie es durchs Netz ginge. */
    final List<String> hochgeladen = new ArrayList<>();

    FesterServer() {
        einkauf.add(new String[] {"Früchte & Gemüse", "e1", "Äpfel"});
        einkauf.add(new String[] {"Früchte & Gemüse", "e2", "Rüebli"});
        einkauf.add(new String[] {"Molkerei", "e3", "Milch"});
        einkauf.add(new String[] {"Molkerei", "e4", "Joghurt nature"});
        einkauf.add(new String[] {"Sonstiges", "e5", "Kerzen"});
        notiz("n1", "Ferien", "☐ Koffer packen\n☐ Pflanzen giessen\n☑ Hotel buchen", "gelb");
        notiz("n2", "Geschenkideen", "Buch, Kochkurs, Konzertkarten", "default");
        notiz("n3", "", "Velo in den Service bringen", "blau");
        notiz("n4", "Rezepte", "Risotto: Reis, Bouillon, Parmesan", "gruen");
    }

    void notiz(String id, String titel, String text, String farbe) {
        try {
            notizen.put(new JSONObject().put("id", id).put("titel", titel).put("text", text)
                    .put("liste", false).put("farbe", farbe).put("geteilt", false));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Die letzte Anfrage, die so beginnt – oder null. */
    String letzte(String anfang) {
        for (int i = anfragen.size() - 1; i >= 0; i--) if (anfragen.get(i).startsWith(anfang)) return anfragen.get(i);
        return null;
    }

    @Override
    public Api.Antwort senden(String methode, String adresse, String schluessel, String json) throws IOException {
        String pfad = adresse.replace("https://manager-api.alae.app", "");
        anfragen.add(methode + " " + pfad + (json == null ? "" : " " + json));
        if (offline) throw new IOException("kein Netz");
        try {
            if (pfad.equals("/api/widget/verbinden")) {
                JSONObject daten = new JSONObject(json);
                if (!CODE.equals(daten.getString("code"))) {
                    return new Api.Antwort(400, "{\"error\":{\"code\":\"kopplung_ungueltig\",\"message\":\"Der Code ist abgelaufen.\"}}");
                }
                return new Api.Antwort(201, new JSONObject().put("token", SCHLUESSEL).put("name", "Test").toString());
            }
            if (!SCHLUESSEL.equals(schluessel)) {
                return new Api.Antwort(401, "{\"error\":{\"code\":\"unauthorized\",\"message\":\"Nicht verbunden.\"}}");
            }
            if (methode.equals("POST") && pfad.equals("/api/widget/ki/auftraege")) {
                return new Api.Antwort(201, new JSONObject().put("id", AUFTRAG).toString());
            }
            if (methode.equals("GET") && pfad.equals("/api/widget/einkauf")) return new Api.Antwort(200, einkaufJson());
            if (methode.equals("POST") && pfad.equals("/api/widget/einkauf")) {
                JSONObject d = new JSONObject(json);
                einkauf.add(new String[] {"Sonstiges", d.getString("id"), d.getString("text")});
                return new Api.Antwort(201, new JSONObject().put("eintrag", d).toString());
            }
            if (methode.equals("PATCH") && pfad.startsWith("/api/widget/einkauf/")) {
                String id = pfad.substring("/api/widget/einkauf/".length());
                boolean erledigt = new JSONObject(json).getBoolean("erledigt");
                if (erledigt) {
                    for (Iterator<String[]> it = einkauf.iterator(); it.hasNext(); ) if (it.next()[1].equals(id)) it.remove();
                }
                return new Api.Antwort(204, "");
            }
            if (methode.equals("GET") && pfad.startsWith("/api/widget/notizen")) {
                JSONArray antwort = new JSONArray();
                if (pfad.contains("ids=")) {
                    String ids = android.net.Uri.parse("x:/" + pfad).getQueryParameter("ids");
                    for (String id : ids.split(",")) {
                        for (int i = 0; i < notizen.length(); i++) {
                            if (notizen.getJSONObject(i).getString("id").equals(id)) antwort.put(notizen.getJSONObject(i));
                        }
                    }
                } else {
                    int anzahl = pfad.contains("anzahl=") ? Integer.parseInt(pfad.replaceAll(".*anzahl=(\\d+).*", "$1")) : 300;
                    for (int i = 0; i < Math.min(anzahl, notizen.length()); i++) antwort.put(notizen.getJSONObject(i));
                }
                return new Api.Antwort(200, new JSONObject().put("notizen", antwort).toString());
            }
            if (methode.equals("POST") && pfad.equals("/api/widget/notizen")) {
                JSONObject d = new JSONObject(json);
                return new Api.Antwort(201, new JSONObject().put("notiz", d).toString());
            }
        } catch (JSONException e) {
            return new Api.Antwort(400, "{\"error\":{\"message\":\"" + e.getMessage() + "\"}}");
        }
        return new Api.Antwort(404, "{\"error\":{\"message\":\"Nicht gefunden.\"}}");
    }

    @Override
    public Api.Antwort hochladen(String adresse, String schluessel, Formular formular) throws IOException {
        anfragen.add("POST " + adresse.replace("https://manager-api.alae.app", "") + " (Datei)");
        if (offline) throw new IOException("kein Netz");
        if (!SCHLUESSEL.equals(schluessel)) return new Api.Antwort(401, "");
        ByteArrayOutputStream aus = new ByteArrayOutputStream();
        formular.schreiben(aus);
        if (aus.size() != formular.laenge()) throw new AssertionError("Die Länge stimmt nicht");
        String text = aus.toString(StandardCharsets.UTF_8.name());
        if (text.contains("Content-Type: application/zip")) {
            return new Api.Antwort(400, "{\"error\":{\"message\":\"Dateityp wird nicht unterstützt.\"}}");
        }
        hochgeladen.add(text);
        return new Api.Antwort(201, "{\"datei\":{}}");
    }

    private String einkaufJson() throws JSONException {
        JSONArray abteilungen = new JSONArray();
        JSONObject gruppe = null;
        for (String[] e : einkauf) {
            if (gruppe == null || !gruppe.getString("name").equals(e[0])) {
                gruppe = new JSONObject().put("name", e[0]).put("eintraege", new JSONArray());
                abteilungen.put(gruppe);
            }
            gruppe.getJSONArray("eintraege").put(new JSONObject().put("id", e[1]).put("text", e[2]));
        }
        return new JSONObject().put("abteilungen", abteilungen).put("offen", einkauf.size()).toString();
    }
}
