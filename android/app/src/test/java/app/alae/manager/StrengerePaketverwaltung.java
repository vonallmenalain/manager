package app.alae.manager;

import android.content.ComponentName;
import android.content.pm.PackageManager;

import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;
import org.robolectric.shadows.ShadowApplicationPackageManager;

/**
 * Paketverwaltung wie auf dem Telefon: Einen Bestandteil, der nicht im
 * Manifest steht, kann man nicht ein- oder ausschalten – Android wirft dann
 * «Component class … does not exist in …». Robolectric merkt sich sonst
 * einfach den Zustand, und genau so ist der Absturz beim Start (Version 1)
 * durch die Tests gerutscht.
 */
@Implements(className = "android.app.ApplicationPackageManager", isInAndroidSdk = false)
public class StrengerePaketverwaltung extends ShadowApplicationPackageManager {
    @Implementation
    @Override
    protected void setComponentEnabledSetting(ComponentName bestandteil, int zustand, int flags) {
        // Robolectrics eigene Hilfsteile (org.robolectric.fakes) nicht prüfen
        if (!bestandteil.getClassName().startsWith("org.robolectric.") && !bekannt(bestandteil)) {
            throw new IllegalArgumentException("Component class " + bestandteil.getClassName()
                    + " does not exist in " + bestandteil.getPackageName());
        }
        super.setComponentEnabledSetting(bestandteil, zustand, flags);
    }

    private static boolean bekannt(ComponentName c) {
        PackageManager pm = RuntimeEnvironment.getApplication().getPackageManager();
        int alle = PackageManager.MATCH_DISABLED_COMPONENTS;
        try { pm.getActivityInfo(c, alle); return true; } catch (PackageManager.NameNotFoundException ignored) { }
        try { pm.getReceiverInfo(c, alle); return true; } catch (PackageManager.NameNotFoundException ignored) { }
        try { pm.getServiceInfo(c, alle); return true; } catch (PackageManager.NameNotFoundException ignored) { }
        try { pm.getProviderInfo(c, alle); return true; } catch (PackageManager.NameNotFoundException ignored) { }
        return false;
    }
}
