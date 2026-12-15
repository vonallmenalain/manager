package app.alae.manager;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.browser.customtabs.CustomTabsCallback;

import com.google.androidbrowserhelper.trusted.LauncherActivity;

/**
 * Öffnet den Manager als Trusted Web Activity – vom App-Symbol «Manager
 * Widget» und aus den Widgets (dann mit der Adresse der Seite, etwa
 * notizen?notiz=…).
 *
 * Sind die Widgets noch nicht verbunden, öffnet das App-Symbol gleich die
 * Frage zum Verbinden ({@link Verbindung}); dasselbe tut «Verbinden» im Widget.
 */
public class StartActivity extends LauncherActivity {
    static final String AKTION_VERBINDEN = "app.alae.manager.VERBINDEN";
    private static final String TAG = "Manager";

    @Override
    protected Uri getLaunchingUrl() {
        Intent intent = getIntent();
        String aktion = intent == null ? null : intent.getAction();
        boolean vomSymbol = Intent.ACTION_MAIN.equals(aktion) && intent.getData() == null;
        if (AKTION_VERBINDEN.equals(aktion) || (vomSymbol && !Verbindung.verbunden(this))) {
            return Verbindung.verbindenAdresse(this, Verbindung.anfragen(this));
        }
        return super.getLaunchingUrl();
    }

    /**
     * Chrome meldet Verstösse gegen die TWA-Qualitätsregeln (Seite mit 404,
     * offline nicht erreichbar, Digital Asset Links nicht bestätigt). Der
     * QualityEnforcer der Bibliothek lässt die App dann absichtlich abstürzen.
     * Hier nur protokollieren: Chrome zeigt die Seite trotzdem – notfalls mit
     * Adressleiste, was man sieht und beheben kann.
     */
    @Override
    protected CustomTabsCallback getCustomTabsCallback() {
        return new CustomTabsCallback() {
            @Nullable
            @Override
            public Bundle extraCallbackWithResult(@NonNull String name, @Nullable Bundle args) {
                String grund = args != null ? args.getString("crash_reason") : null;
                if (grund != null) Log.w(TAG, "Chrome meldet: " + grund);
                return null;
            }
        };
    }
}
