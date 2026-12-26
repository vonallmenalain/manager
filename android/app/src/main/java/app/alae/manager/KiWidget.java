package app.alae.manager;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

/**
 * Widget «KI Assistent»: aufgebaut wie das Eingabefeld in der App. Das Feld
 * öffnet das Fenster zum Tippen ({@link KiActivity}) – in einem Widget selbst
 * erlaubt Android keine Eingabe. Der Schalter «Direkt ausführen» wirkt hier.
 */
public class KiWidget extends AppWidgetProvider {
    static final String AKTION_DIREKT = "app.alae.manager.KI_DIREKT";
    static final String SPEICHER = "ki";
    private static final String DIREKT = "direkt";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] widgets) {
        for (int id : widgets) manager.updateAppWidget(id, ansicht(context, id));
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle optionen) {
        manager.updateAppWidget(id, ansicht(context, id));
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (AKTION_DIREKT.equals(intent.getAction())) {
            setzeDirekt(context, intent.getBooleanExtra(RemoteViews.EXTRA_CHECKED, false));
        } else {
            super.onReceive(context, intent);
        }
    }

    private static SharedPreferences speicher(Context context) {
        return context.getSharedPreferences(SPEICHER, Context.MODE_PRIVATE);
    }

    /** Aufträge sofort ausführen, ohne Bestätigung? Im Widget und im Fenster dasselbe. */
    static boolean direkt(Context context) {
        return speicher(context).getBoolean(DIREKT, false);
    }

    static void setzeDirekt(Context context, boolean ein) {
        speicher(context).edit().putBoolean(DIREKT, ein).apply();
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        for (int id : ids(context)) manager.updateAppWidget(id, ansicht(context, id));
    }

    static int[] ids(Context context) {
        return AppWidgetManager.getInstance(context).getAppWidgetIds(new ComponentName(context, KiWidget.class));
    }

    /** Ist das Widget im Hochformat so niedrig, dass der Kopf dem Feld den Platz nähme? */
    static boolean niedrig(int hoeheDp) {
        return hoeheDp > 0 && hoeheDp < 145;
    }

    static RemoteViews ansicht(Context context, int id) {
        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_ki);
        Bundle o = AppWidgetManager.getInstance(context).getAppWidgetOptions(id);
        boolean ohneKopf = o != null && niedrig(o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT));
        v.setViewVisibility(R.id.kopf, ohneKopf ? View.GONE : View.VISIBLE);

        v.setOnClickPendingIntent(R.id.kopf, Oeffnen.manager(context, Oeffnen.code(id, 1), "ki"));
        v.setOnClickPendingIntent(R.id.feld, Oeffnen.ki(context, Oeffnen.code(id, 2), KiActivity.TEXT));
        v.setOnClickPendingIntent(R.id.anhaengen, Oeffnen.ki(context, Oeffnen.code(id, 3), KiActivity.ANHANG));
        v.setOnClickPendingIntent(R.id.diktieren, Oeffnen.ki(context, Oeffnen.code(id, 4), KiActivity.SPRACHE));

        v.setCompoundButtonChecked(R.id.direkt, direkt(context));
        // Android ergänzt die neue Stellung (EXTRA_CHECKED), deshalb veränderbar.
        Intent umlegen = new Intent(context, KiWidget.class).setAction(AKTION_DIREKT);
        v.setOnCheckedChangeResponse(R.id.direkt, RemoteViews.RemoteResponse.fromPendingIntent(
                PendingIntent.getBroadcast(context, Oeffnen.code(id, 5), umlegen,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE)));
        return v;
    }
}
