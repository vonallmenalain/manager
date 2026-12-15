package app.alae.manager;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

/**
 * Schickt ab, was offline liegen blieb – sobald wieder Netz da ist. Ohne das
 * wartete ein im Laden abgehakter Eintrag bis zum nächsten Tipp ins Widget
 * oder bis zur nächsten halben Stunde.
 */
public class AbgleichJob extends JobService {
    static final int JOB_ID = 1;

    /** Nur wenn etwas wartet; ein zweiter Aufruf ersetzt den ersten. */
    static void planen(Context context) {
        if (Warteschlange.anzahl(context) == 0) return;
        JobScheduler planer = context.getSystemService(JobScheduler.class);
        if (planer == null) return;
        planer.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(context, AbgleichJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .build());
    }

    @Override
    public boolean onStartJob(JobParameters parameter) {
        Context app = getApplicationContext();
        Abgleich.arbeit.execute(() -> {
            boolean erreicht = Abgleich.jetzt(app);
            // Netz da, Server nicht: Android versucht es mit wachsendem Abstand
            // wieder – nicht sofort, sonst liefe das im Kreis.
            jobFinished(parameter, !erreicht && Warteschlange.anzahl(app) > 0);
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters parameter) {
        return Warteschlange.anzahl(getApplicationContext()) > 0;
    }
}
