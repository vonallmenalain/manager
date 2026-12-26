package app.alae.manager;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;

/**
 * Die Wege aus einem Widget hinaus: in den Manager, zur Eingabe, zum Verbinden.
 *
 * Jede Kombination aus Widget und Knopf bekommt einen eigenen requestCode
 * ({@link #code}) – sonst überschreiben sich PendingIntents mit denselben
 * Eckdaten gegenseitig, und ein Knopf tut plötzlich, was ein anderer sollte.
 */
final class Oeffnen {
    private Oeffnen() {
    }

    /** Ein requestCode je Widget und Knopf (bis 16 Knöpfe pro Widget). */
    static int code(int widget, int knopf) {
        return widget * 16 + knopf;
    }

    /** Eine Seite des Managers, z. B. „einkauf" oder „notizen?notiz=…". */
    static Intent seite(Context context, String pfad) {
        // Neue Aufgabe: Ein offener Manager zeigt sofort diese Seite.
        return new Intent(context, StartActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .setData(Uri.parse(context.getString(R.string.web_url) + pfad))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
    }

    static PendingIntent manager(Context context, int code, String pfad) {
        return PendingIntent.getActivity(context, code, seite(context, pfad),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * Vorlage für die Notizen in der Liste: Die Zeile ergänzt die Adresse
     * (fillInIntent). Deshalb veränderbar – aber mit fester Ziel-Activity.
     */
    static PendingIntent managerVorlage(Context context, int code) {
        Intent i = new Intent(context, StartActivity.class)
                .setAction(Intent.ACTION_VIEW)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        return PendingIntent.getActivity(context, code, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
    }

    /** Der Manager mit der Frage, ob die Widgets verbunden werden sollen. */
    static PendingIntent verbinden(Context context, int code) {
        Intent i = new Intent(context, StartActivity.class)
                .setAction(StartActivity.AKTION_VERBINDEN)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        return PendingIntent.getActivity(context, code, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static Intent eingabe(Context context, String art) {
        return new Intent(context, EingabeActivity.class)
                .putExtra(EingabeActivity.EXTRA_ART, art)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
    }

    /** Das kleine Eingabefenster: neuer Eintrag oder neue Notiz. */
    static PendingIntent eingabe(Context context, int code, String art) {
        return PendingIntent.getActivity(context, code, eingabe(context, art),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static Intent ki(Context context, String art) {
        return new Intent(context, KiActivity.class)
                .putExtra(KiActivity.EXTRA_ART, art)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
    }

    /** Ein Auftrag an den KI Assistenten: getippt, gesprochen oder mit einer Datei. */
    static PendingIntent ki(Context context, int code, String art) {
        return PendingIntent.getActivity(context, code, ki(context, art),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Eine feste Zahl für eine Kennung – damit die Liste beim Neuzeichnen nicht springt. */
    static long stabileId(String text) {
        long h = 0xcbf29ce484222325L;
        for (int i = 0; i < text.length(); i++) {
            h ^= text.charAt(i);
            h *= 0x100000001b3L;
        }
        return h;
    }
}
