package app.alae.manager;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.text.format.DateFormat;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.util.Date;
import java.util.List;

/**
 * Widget «Einkaufsliste»: die offenen Einträge nach Abteilung, in der
 * Reihenfolge des Ladenrundgangs wie in der App. Antippen hakt ab, + trägt
 * Neues ein, ⟳ lädt neu. Erledigtes zeigt es nicht – im Laden zählt, was noch
 * fehlt.
 */
public class EinkaufWidget extends AppWidgetProvider {
    static final String AKTION_ABHAKEN = "app.alae.manager.EINKAUF_ABHAKEN";
    static final String AKTION_RUECKGAENGIG = "app.alae.manager.EINKAUF_RUECKGAENGIG";
    static final String AKTION_AKTUALISIEREN = "app.alae.manager.EINKAUF_AKTUALISIEREN";
    static final String EXTRA_ID = "app.alae.manager.ID";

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
        String aktion = intent.getAction();
        if (AKTION_ABHAKEN.equals(aktion)) {
            String id = intent.getStringExtra(EXTRA_ID);
            if (id != null) Einkauf.abhaken(context, id);
        } else if (AKTION_RUECKGAENGIG.equals(aktion)) {
            Einkauf.rueckgaengig(context);
        } else if (!AKTION_AKTUALISIEREN.equals(aktion)) {
            super.onReceive(context, intent);
            return;
        }
        // Erst zeigen, was getippt wurde, dann zum Server.
        alleZeichnen(context);
        Abgleich.imHintergrund(context, goAsync());
    }

    static int[] ids(Context context) {
        return AppWidgetManager.getInstance(context).getAppWidgetIds(new ComponentName(context, EinkaufWidget.class));
    }

    static void alleZeichnen(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        for (int id : ids(context)) manager.updateAppWidget(id, ansicht(context, id));
    }

    private static PendingIntent aktion(Context context, int id, int knopf, String aktion) {
        Intent i = new Intent(context, EinkaufWidget.class)
                .setAction(aktion)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        return PendingIntent.getBroadcast(context, Oeffnen.code(id, knopf), i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Weniger als 230 dp breit (im Hochformat)? */
    static boolean schmal(Context context, int id) {
        Bundle o = AppWidgetManager.getInstance(context).getAppWidgetOptions(id);
        int breite = o == null ? 0 : o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
        return breite > 0 && breite < 230;
    }

    static RemoteViews ansicht(Context context, int id) {
        String paket = context.getPackageName();
        RemoteViews v = new RemoteViews(paket, R.layout.widget_einkauf);
        v.setOnClickPendingIntent(R.id.kopf, Oeffnen.manager(context, Oeffnen.code(id, 1), "einkauf"));
        v.setOnClickPendingIntent(R.id.aktualisieren, aktion(context, id, 2, AKTION_AKTUALISIEREN));
        v.setOnClickPendingIntent(R.id.hinzufuegen,
                Oeffnen.eingabe(context, Oeffnen.code(id, 3), EingabeActivity.EINKAUF));

        boolean verbunden = Verbindung.verbunden(context);
        v.setViewVisibility(R.id.nicht_verbunden, verbunden ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.liste, verbunden ? View.VISIBLE : View.GONE);
        if (!verbunden) {
            v.setOnClickPendingIntent(R.id.verbinden, Oeffnen.verbinden(context, Oeffnen.code(id, 4)));
            v.setTextViewText(R.id.anzahl, "");
            v.setViewVisibility(R.id.hinweis, View.GONE);
            v.setViewVisibility(R.id.leer, View.GONE);
            return v;
        }

        List<Einkauf.Zeile> zeilen = Einkauf.zeilen(context);
        int offen = Einkauf.offen(zeilen);
        v.setTextViewText(R.id.anzahl, offen > 0 ? context.getString(R.string.offen_anzahl, offen) : "");
        // Schmal hat „5 offen" neben Titel und Knöpfen keinen Platz mehr.
        v.setViewVisibility(R.id.anzahl, schmal(context, id) ? View.GONE : View.VISIBLE);

        RemoteViews.RemoteCollectionItems.Builder liste = new RemoteViews.RemoteCollectionItems.Builder()
                .setHasStableIds(true)
                .setViewTypeCount(2);
        for (Einkauf.Zeile z : zeilen) {
            if (z.ueberschrift) {
                RemoteViews kopf = new RemoteViews(paket, R.layout.zeile_abteilung);
                kopf.setTextViewText(R.id.abteilung, z.text);
                liste.addItem(Oeffnen.stabileId("abteilung:" + z.text), kopf);
                continue;
            }
            RemoteViews eintrag = new RemoteViews(paket, R.layout.zeile_eintrag);
            eintrag.setTextViewText(R.id.text, z.text);
            eintrag.setImageViewResource(R.id.kreis, z.wartet ? R.drawable.ic_wartet : R.drawable.ic_kreis);
            eintrag.setContentDescription(R.id.zeile, context.getString(R.string.einkauf_abhaken, z.text));
            eintrag.setOnClickFillInIntent(R.id.zeile, new Intent().putExtra(EXTRA_ID, z.id));
            liste.addItem(Oeffnen.stabileId(z.id), eintrag);
        }
        v.setRemoteAdapter(R.id.liste, liste.build());
        // Vorlage für jede Zeile: Sie ergänzt nur die Kennung. Veränderbar,
        // damit das geht – aber nur an dieses Widget gerichtet.
        Intent abhaken = new Intent(context, EinkaufWidget.class)
                .setAction(AKTION_ABHAKEN)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        v.setPendingIntentTemplate(R.id.liste, PendingIntent.getBroadcast(context, Oeffnen.code(id, 5), abhaken,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE));
        v.setEmptyView(R.id.liste, R.id.leer);
        v.setTextViewText(R.id.leer, context.getString(
                Einkauf.geladenUm(context) == 0 ? R.string.laedt : R.string.einkauf_leer));

        hinweis(context, v, id);
        return v;
    }

    /** Die Zeile über der Liste: Rückgängig, sonst ob etwas offline wartet. */
    private static void hinweis(Context context, RemoteViews v, int id) {
        JSONObject zuletzt = Einkauf.zuletzt(context);
        CharSequence text = null;
        if (zuletzt != null) {
            text = context.getString(R.string.rueckgaengig, zuletzt.optString("text"));
            v.setOnClickPendingIntent(R.id.hinweis, aktion(context, id, 6, AKTION_RUECKGAENGIG));
        } else if (Abgleich.offline(context)) {
            int wartet = Warteschlange.anzahl(context);
            long stand = Einkauf.geladenUm(context);
            if (wartet > 0) text = context.getResources().getQuantityString(R.plurals.offline_warten, wartet, wartet);
            else if (stand > 0) text = context.getString(R.string.offline_stand, uhrzeit(context, stand));
            v.setOnClickPendingIntent(R.id.hinweis, aktion(context, id, 6, AKTION_AKTUALISIEREN));
        }
        v.setViewVisibility(R.id.hinweis, text == null ? View.GONE : View.VISIBLE);
        if (text != null) v.setTextViewText(R.id.hinweis, text);
    }

    static String uhrzeit(Context context, long zeit) {
        return DateFormat.getTimeFormat(context).format(new Date(zeit));
    }
}
