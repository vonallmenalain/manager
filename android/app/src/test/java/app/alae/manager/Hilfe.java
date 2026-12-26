package app.alae.manager;

import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.appwidget.AppWidgetHostView;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.ListAdapter;
import android.widget.ListView;
import android.widget.RemoteViews;
import android.widget.TextView;

import androidx.core.content.FileProvider;

import org.robolectric.util.ReflectionHelpers;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Was die Tests der Widgets gemeinsam brauchen. */
final class Hilfe {
    private Hilfe() {
    }

    /** Alles frisch: kein Speicher, direkt rechnen, der feste Server statt des Netzes. */
    static FesterServer vorbereiten(Application app, boolean verbunden) {
        for (String s : new String[] {Verbindung.SPEICHER, Einkauf.SPEICHER, NotizenWidget.SPEICHER, KiWidget.SPEICHER, "warteschlange", "abgleich"}) {
            app.getSharedPreferences(s, Context.MODE_PRIVATE).edit().clear().commit();
        }
        Abgleich.arbeit = Runnable::run;
        KiActivity.arbeit = Runnable::run;
        // Der FileProvider merkt sich seine Ordner; jeder Test hat aber einen eigenen.
        ReflectionHelpers.<Map<?, ?>>getStaticField(FileProvider.class, "sCache").clear();
        FesterServer server = new FesterServer();
        Api.transport = server;
        if (verbunden) Verbindung.speichern(app, FesterServer.SCHLUESSEL, "Test");
        return server;
    }

    /**
     * Legt das Widget in der Grösse an und baut es so auf, wie es der Startbildschirm tut: die
     * zuletzt geschickte Ansicht wird in einen echten Widget-Rahmen gesetzt. Nur so kommt auch
     * die Liste (RemoteCollectionItems) mit, die Robolectrics eigene Ansicht auslässt.
     */
    static View aufbauen(Application app, int id, int breiteDp, int hoeheDp) {
        Bundle o = new Bundle();
        o.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, breiteDp);
        o.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, breiteDp);
        o.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, hoeheDp);
        o.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, hoeheDp);
        AppWidgetManager manager = AppWidgetManager.getInstance(app);
        manager.updateAppWidgetOptions(id, o);
        AppWidgetHostView rahmen = new AppWidgetHostView(app);
        rahmen.setAppWidget(id, manager.getAppWidgetInfo(id));
        rahmen.addView(zuletzt(manager, id).apply(app, rahmen));
        float d = app.getResources().getDisplayMetrics().density;
        int w = Math.round(breiteDp * d), h = Math.round(hoeheDp * d);
        rahmen.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
        rahmen.layout(0, 0, w, h);
        return rahmen;
    }

    /** Die Ansicht, die das Widget zuletzt an Android geschickt hat. */
    static RemoteViews zuletzt(AppWidgetManager manager, int id) {
        try {
            Object schatten = shadowOf(manager);
            Field infos = schatten.getClass().getDeclaredField("widgetInfos");
            infos.setAccessible(true);
            Object info = ((Map<?, ?>) infos.get(schatten)).get(id);
            Field letzte = info.getClass().getDeclaredField("lastRemoteViews");
            letzte.setAccessible(true);
            RemoteViews rv = (RemoteViews) letzte.get(info);
            if (rv == null) throw new AssertionError("Widget " + id + " hat noch nichts gezeichnet");
            return rv;
        } catch (ReflectiveOperationException e) {
            throw new AssertionError(e);
        }
    }

    /** Die Texte der Liste im Widget, Überschriften gross geschrieben wie angezeigt. */
    static List<String> zeilen(View widget) {
        ListView liste = widget.findViewById(R.id.liste);
        ListAdapter a = liste.getAdapter();
        List<String> texte = new ArrayList<>();
        if (a == null) return texte;
        for (int i = 0; i < a.getCount(); i++) {
            View zeile = a.getView(i, null, liste);
            texte.add(text(zeile));
        }
        return texte;
    }

    private static String text(View zeile) {
        TextView abteilung = zeile.findViewById(R.id.abteilung);
        if (abteilung != null) return "# " + abteilung.getText();
        TextView eintrag = zeile.findViewById(R.id.text);
        if (eintrag != null) return eintrag.getText().toString();
        TextView titel = zeile.findViewById(R.id.notiz_titel);
        TextView text = zeile.findViewById(R.id.notiz_text);
        return (titel.getVisibility() == View.VISIBLE ? titel.getText() + ": " : "") + text.getText();
    }

    /** Tippt auf die Zeile Nummer i der Liste – wie der Finger auf dem Startbildschirm. */
    static void tippeZeile(View widget, int i) {
        ListView liste = widget.findViewById(R.id.liste);
        View zeile = liste.getChildAt(i - liste.getFirstVisiblePosition());
        if (zeile == null) throw new AssertionError("Zeile " + i + " ist nicht sichtbar");
        if (!liste.performItemClick(zeile, i, liste.getAdapter().getItemId(i))) {
            throw new AssertionError("Zeile " + i + " reagiert nicht");
        }
    }

    /** Tippt in der Zeile Nummer i auf die Ansicht ziel (z. B. die Karte einer Notiz). */
    static void tippeZeile(View widget, int i, int ziel) {
        ListView liste = widget.findViewById(R.id.liste);
        View zeile = liste.getChildAt(i - liste.getFirstVisiblePosition());
        if (zeile == null) throw new AssertionError("Zeile " + i + " ist nicht sichtbar");
        View v = zeile.findViewById(ziel);
        if (v == null || !v.performClick()) throw new AssertionError("Zeile " + i + " reagiert nicht");
    }

    /** Der zuletzt verschickte Broadcast, an den Empfänger zugestellt (wie Android). */
    static Intent zustellen(Application app, android.content.BroadcastReceiver empfaenger) {
        List<Intent> b = shadowOf(app).getBroadcastIntents();
        Intent i = b.get(b.size() - 1);
        empfaenger.onReceive(app, i);
        return i;
    }
}
