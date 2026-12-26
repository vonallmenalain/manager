package app.alae.manager;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.widget.RemoteViews;

/**
 * Widget «KI Assistent – Sprache»: so gross wie ein App-Symbol. Ein Tipp, und
 * das Telefon hört zu; das Gesagte geht gleich an den KI Assistenten.
 */
public class KiSpracheWidget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] widgets) {
        for (int id : widgets) {
            RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_ki_sprache);
            v.setOnClickPendingIntent(R.id.knopf, Oeffnen.ki(context, Oeffnen.code(id, 1), KiActivity.SPRACHE));
            manager.updateAppWidget(id, v);
        }
    }
}
