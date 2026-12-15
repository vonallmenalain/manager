package app.alae.manager;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

/**
 * Widget «Neue Notiz»: ein einziger Knopf, der das Eingabefenster öffnet.
 * Lädt nie etwas und braucht kein Netz, bis man speichert.
 */
public class SchnellNotizWidget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] widgets) {
        for (int id : widgets) manager.updateAppWidget(id, ansicht(context, id));
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle optionen) {
        manager.updateAppWidget(id, ansicht(context, id));
    }

    /** Ist das Widget so schmal, dass neben dem Stift kein Text mehr Platz hat? */
    static boolean kompakt(int breiteDp) {
        return breiteDp > 0 && breiteDp < 100;
    }

    static RemoteViews ansicht(Context context, int id) {
        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_schnellnotiz);
        Bundle o = AppWidgetManager.getInstance(context).getAppWidgetOptions(id);
        boolean klein = o != null && kompakt(o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH));
        v.setViewVisibility(R.id.knopf_text, klein ? View.GONE : View.VISIBLE);
        v.setContentDescription(R.id.knopf, context.getString(R.string.schnellnotiz_text));
        v.setOnClickPendingIntent(R.id.knopf, Oeffnen.eingabe(context, Oeffnen.code(id, 1), EingabeActivity.NOTIZ));
        return v;
    }
}
