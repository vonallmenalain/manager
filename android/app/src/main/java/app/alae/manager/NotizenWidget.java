package app.alae.manager;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;

/**
 * Widget «Notizen»: die zuletzt bearbeiteten Notizen des Haushalts – oder die,
 * die man ausgewählt hat ({@link NotizenAuswahlActivity}, lange drücken →
 * Einstellungen). Antippen öffnet die Notiz im Manager, + schreibt eine neue.
 *
 * Gespeichert pro Widget: die Einstellung und die zuletzt geladenen Notizen.
 */
public class NotizenWidget extends AppWidgetProvider {
    static final String AKTION_AKTUALISIEREN = "app.alae.manager.NOTIZEN_AKTUALISIEREN";
    static final String SPEICHER = "notizen_widget";
    static final String ZULETZT = "zuletzt";
    static final String AUSWAHL = "auswahl";
    static final int ANZAHL_STANDARD = 3;
    private static final String TAG = "Manager";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] widgets) {
        for (int id : widgets) manager.updateAppWidget(id, ansicht(context, id));
        Abgleich.imHintergrund(context, goAsync());
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle optionen) {
        manager.updateAppWidget(id, ansicht(context, id));
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (AKTION_AKTUALISIEREN.equals(intent.getAction())) {
            Abgleich.imHintergrund(context, goAsync());
            return;
        }
        super.onReceive(context, intent);
    }

    @Override
    public void onDeleted(Context context, int[] widgets) {
        SharedPreferences.Editor e = speicher(context).edit();
        for (int id : widgets) {
            e.remove(modusSchluessel(id)).remove(anzahlSchluessel(id)).remove(idsSchluessel(id))
                    .remove(listeSchluessel(id)).remove(geladenSchluessel(id));
        }
        e.apply();
    }

    static SharedPreferences speicher(Context context) {
        return context.getSharedPreferences(SPEICHER, Context.MODE_PRIVATE);
    }

    static String modusSchluessel(int id) {
        return "modus_" + id;
    }

    static String anzahlSchluessel(int id) {
        return "anzahl_" + id;
    }

    static String idsSchluessel(int id) {
        return "ids_" + id;
    }

    private static String listeSchluessel(int id) {
        return "liste_" + id;
    }

    private static String geladenSchluessel(int id) {
        return "geladen_" + id;
    }

    static String modus(Context context, int id) {
        return AUSWAHL.equals(speicher(context).getString(modusSchluessel(id), ZULETZT)) ? AUSWAHL : ZULETZT;
    }

    static int anzahl(Context context, int id) {
        return speicher(context).getInt(anzahlSchluessel(id), ANZAHL_STANDARD);
    }

    /** Die gewählten Notizen, durch Komma getrennt (leer: keine). */
    static String auswahl(Context context, int id) {
        return speicher(context).getString(idsSchluessel(id), "");
    }

    /** Neue Einstellung; die alte Liste gilt nicht mehr. */
    static void einstellen(Context context, int id, String modus, int anzahl, String ids) {
        speicher(context).edit()
                .putString(modusSchluessel(id), modus)
                .putInt(anzahlSchluessel(id), anzahl)
                .putString(idsSchluessel(id), ids)
                .remove(listeSchluessel(id))
                .remove(geladenSchluessel(id))
                .apply();
    }

    static int[] ids(Context context) {
        return AppWidgetManager.getInstance(context).getAppWidgetIds(new ComponentName(context, NotizenWidget.class));
    }

    static void alleZeichnen(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        for (int id : ids(context)) manager.updateAppWidget(id, ansicht(context, id));
    }

    /** Lädt die Notizen dieses Widgets vom Server (nicht auf dem Hauptthread). */
    static void laden(Context context, int id) throws IOException, Api.NichtVerbunden {
        String pfad;
        if (AUSWAHL.equals(modus(context, id))) {
            String ids = auswahl(context, id);
            if (ids.isEmpty()) {
                speichern(context, id, new JSONArray());
                return;
            }
            pfad = "/api/widget/notizen?ids=" + Uri.encode(ids, ",");
        } else {
            pfad = "/api/widget/notizen?anzahl=" + anzahl(context, id);
        }
        try {
            JSONObject antwort = Api.aufrufen(context, "GET", pfad, null, true);
            JSONArray notizen = antwort.optJSONArray("notizen");
            speichern(context, id, notizen == null ? new JSONArray() : notizen);
        } catch (Api.Abgelehnt e) {
            Log.w(TAG, "Notizen abgelehnt: " + e.getMessage());
        }
    }

    private static void speichern(Context context, int id, JSONArray notizen) {
        speicher(context).edit()
                .putString(listeSchluessel(id), notizen.toString())
                .putLong(geladenSchluessel(id), System.currentTimeMillis())
                .apply();
    }

    static JSONArray notizen(Context context, int id) {
        try {
            return new JSONArray(speicher(context).getString(listeSchluessel(id), "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    static int hintergrund(String farbe) {
        switch (farbe == null ? "" : farbe) {
            case "gelb":
                return R.drawable.notiz_gelb;
            case "gruen":
                return R.drawable.notiz_gruen;
            case "blau":
                return R.drawable.notiz_blau;
            case "rosa":
                return R.drawable.notiz_rosa;
            default:
                return R.drawable.notiz_default;
        }
    }

    static RemoteViews ansicht(Context context, int id) {
        String paket = context.getPackageName();
        RemoteViews v = new RemoteViews(paket, R.layout.widget_notizen);
        v.setOnClickPendingIntent(R.id.titel, Oeffnen.manager(context, Oeffnen.code(id, 1), "notizen"));
        Intent neu = new Intent(context, NotizenWidget.class)
                .setAction(AKTION_AKTUALISIEREN)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        v.setOnClickPendingIntent(R.id.aktualisieren, PendingIntent.getBroadcast(context, Oeffnen.code(id, 2), neu,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        v.setOnClickPendingIntent(R.id.hinzufuegen,
                Oeffnen.eingabe(context, Oeffnen.code(id, 3), EingabeActivity.NOTIZ));

        boolean verbunden = Verbindung.verbunden(context);
        v.setViewVisibility(R.id.nicht_verbunden, verbunden ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.liste, verbunden ? View.VISIBLE : View.GONE);
        v.setViewVisibility(R.id.hinweis, View.GONE);
        if (!verbunden) {
            v.setOnClickPendingIntent(R.id.verbinden, Oeffnen.verbinden(context, Oeffnen.code(id, 4)));
            v.setViewVisibility(R.id.leer, View.GONE);
            return v;
        }

        JSONArray notizen = notizen(context, id);
        RemoteViews.RemoteCollectionItems.Builder liste = new RemoteViews.RemoteCollectionItems.Builder()
                .setHasStableIds(true)
                .setViewTypeCount(1);
        for (int i = 0; i < notizen.length(); i++) {
            JSONObject n = notizen.optJSONObject(i);
            if (n == null) continue;
            String titel = n.optString("titel");
            String text = n.optString("text");
            RemoteViews karte = new RemoteViews(paket, R.layout.zeile_notiz);
            karte.setInt(R.id.karte, "setBackgroundResource", hintergrund(n.optString("farbe")));
            karte.setTextViewText(R.id.notiz_titel, titel);
            karte.setViewVisibility(R.id.notiz_titel, titel.isEmpty() ? View.GONE : View.VISIBLE);
            karte.setTextViewText(R.id.notiz_text, text);
            karte.setViewVisibility(R.id.notiz_text, text.isEmpty() ? View.GONE : View.VISIBLE);
            karte.setContentDescription(R.id.karte, titel.isEmpty() ? text : titel);
            Uri adresse = Uri.parse(context.getString(R.string.web_url) + "notizen").buildUpon()
                    .appendQueryParameter("notiz", n.optString("id"))
                    .build();
            karte.setOnClickFillInIntent(R.id.karte, new Intent().setData(adresse));
            liste.addItem(Oeffnen.stabileId(n.optString("id")), karte);
        }
        v.setRemoteAdapter(R.id.liste, liste.build());
        v.setPendingIntentTemplate(R.id.liste, Oeffnen.managerVorlage(context, Oeffnen.code(id, 5)));
        v.setEmptyView(R.id.liste, R.id.leer);

        boolean geladen = speicher(context).getLong(geladenSchluessel(id), 0) > 0;
        int leer = !geladen ? R.string.laedt
                : AUSWAHL.equals(modus(context, id)) ? R.string.notizen_keine_gewaehlt
                : R.string.notizen_leer;
        v.setTextViewText(R.id.leer, context.getString(leer));

        if (Abgleich.offline(context) && geladen) {
            long stand = speicher(context).getLong(geladenSchluessel(id), 0);
            v.setTextViewText(R.id.hinweis, context.getString(R.string.offline_stand, EinkaufWidget.uhrzeit(context, stand)));
            v.setViewVisibility(R.id.hinweis, View.VISIBLE);
            v.setOnClickPendingIntent(R.id.hinweis, PendingIntent.getBroadcast(context, Oeffnen.code(id, 6), neu,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        }
        return v;
    }
}
