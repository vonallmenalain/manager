package app.alae.manager;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import java.io.IOException;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/**
 * Der Abgleich mit dem Server: zuerst die {@link Warteschlange} abschicken,
 * dann die Listen aller Widgets neu laden und alles neu zeichnen.
 *
 * Immer im Hintergrund und einer nach dem anderen ({@link #arbeit}); in den
 * Tests läuft er direkt.
 */
final class Abgleich {
    private static final String SPEICHER = "abgleich";
    private static final String OFFLINE = "offline";
    private static final String TAG = "Manager";

    static Executor arbeit = Executors.newSingleThreadExecutor();

    private Abgleich() {
    }

    /**
     * Im Hintergrund abgleichen. Aus einem Empfänger mit {@code goAsync()}:
     * Sonst darf Android den Prozess beenden, bevor die Antwort da ist.
     */
    static void imHintergrund(Context context, BroadcastReceiver.PendingResult offen) {
        Context app = context.getApplicationContext();
        arbeit.execute(() -> {
            try {
                if (!jetzt(app)) AbgleichJob.planen(app);
            } finally {
                if (offen != null) offen.finish();
            }
        });
    }

    /**
     * Gleicht sofort ab (nicht auf dem Hauptthread aufrufen).
     *
     * @return false, wenn der Server nicht erreichbar war
     */
    static boolean jetzt(Context context) {
        boolean erreicht = true;
        if (Verbindung.verbunden(context)) {
            try {
                Warteschlange.senden(context);
                if (EinkaufWidget.ids(context).length > 0) {
                    Einkauf.geladen(context, Api.aufrufen(context, "GET", "/api/widget/einkauf", null, true));
                }
                for (int id : NotizenWidget.ids(context)) NotizenWidget.laden(context, id);
            } catch (Api.NichtVerbunden e) {
                // Im Manager getrennt: Die Widgets zeigen wieder „Verbinden".
                Verbindung.trennen(context);
            } catch (Api.Abgelehnt e) {
                Log.w(TAG, "Der Server lehnt ab: " + e.getMessage());
            } catch (IOException e) {
                Log.i(TAG, "Kein Netz: " + e.getMessage());
                erreicht = false;
            }
        }
        speicher(context).edit().putBoolean(OFFLINE, !erreicht).apply();
        zeichnen(context);
        return erreicht;
    }

    /** War der Server beim letzten Versuch nicht erreichbar? */
    static boolean offline(Context context) {
        return speicher(context).getBoolean(OFFLINE, false);
    }

    /** Alle Widgets mit dem, was gespeichert ist – ohne Netz. */
    static void zeichnen(Context context) {
        EinkaufWidget.alleZeichnen(context);
        NotizenWidget.alleZeichnen(context);
    }

    private static SharedPreferences speicher(Context context) {
        return context.getSharedPreferences(SPEICHER, Context.MODE_PRIVATE);
    }
}
