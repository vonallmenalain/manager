package app.alae.manager;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.app.Application;
import android.appwidget.AppWidgetManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.speech.RecognizerIntent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.Switch;
import android.widget.TextView;

import androidx.core.content.FileProvider;

import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowActivity;
import org.robolectric.shadows.ShadowAppWidgetManager;
import org.robolectric.shadows.ShadowToast;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

/**
 * Der KI Assistent vom Startbildschirm aus: die beiden Widgets und das Fenster.
 * Der Auftrag geht zum Server, geöffnet wird der Manager mit seiner Kennung.
 */
@RunWith(RobolectricTestRunner.class)
@Config(qualifiers = "w411dp-h891dp-xxhdpi")
public class KiTest {
    private Application app;
    private ShadowAppWidgetManager widgets;
    private FesterServer server;

    @Before
    public void vorbereiten() {
        app = RuntimeEnvironment.getApplication();
        widgets = shadowOf(AppWidgetManager.getInstance(app));
        server = Hilfe.vorbereiten(app, true);
    }

    private ActivityController<KiActivity> oeffnen(String art) {
        return Robolectric.buildActivity(KiActivity.class, Oeffnen.ki(app, art)).setup();
    }

    /** Was die Spracheingabe zurückgibt; null: abgebrochen. */
    private static void gesagt(ActivityController<KiActivity> c, String text) {
        ShadowActivity.IntentForResult anfrage = shadowOf(c.get()).getNextStartedActivityForResult();
        assertEquals(RecognizerIntent.ACTION_RECOGNIZE_SPEECH, anfrage.intent.getAction());
        // steht auch bei den gewöhnlich geöffneten Fenstern
        assertEquals(anfrage.intent, shadowOf(c.get()).getNextStartedActivity());
        assertEquals("de-CH", anfrage.intent.getStringExtra(RecognizerIntent.EXTRA_LANGUAGE));
        Intent antwort = null;
        if (text != null) {
            ArrayList<String> texte = new ArrayList<>();
            texte.add(text);
            antwort = new Intent().putStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS, texte);
        }
        // Wie auf dem Telefon: Das Ergebnis kommt, bevor das Fenster wieder vorne ist.
        c.pause();
        shadowOf(c.get()).receiveResult(anfrage.intent, text == null ? Activity.RESULT_CANCELED : Activity.RESULT_OK, antwort);
    }

    private JSONObject auftrag() throws Exception {
        String pfad = "POST /api/widget/ki/auftraege ";
        String letzte = server.letzte(pfad);
        return letzte == null ? null : new JSONObject(letzte.substring(pfad.length()));
    }

    private void managerOffen(KiActivity a) {
        Intent start = shadowOf(a).getNextStartedActivity();
        assertNotNull("Der Manager geht nicht auf", start);
        assertEquals(StartActivity.class.getName(), start.getComponent().getClassName());
        assertEquals("https://manager.alae.app/app/ki?auftrag=" + FesterServer.AUFTRAG, start.getDataString());
        assertTrue(a.isFinishing());
    }

    private static boolean sichtbar(Activity a) {
        return a.getWindow().getAttributes().alpha > 0;
    }

    private static String meldung(Activity a) {
        TextView v = a.findViewById(R.id.meldung);
        return v.getVisibility() == View.VISIBLE ? v.getText().toString() : null;
    }

    private static List<String> angehaengt(Activity a) {
        List<String> namen = new ArrayList<>();
        ViewGroup liste = a.findViewById(R.id.dateien);
        for (int i = 0; i < liste.getChildCount(); i++) {
            namen.add(((TextView) liste.getChildAt(i).findViewById(R.id.name)).getText().toString());
        }
        return namen;
    }

    /** Eine Datei, wie sie die Auswahl des Telefons anbietet. */
    private Uri datei(String name, String inhalt) {
        Uri adresse = Uri.parse("content://dateien/" + Uri.encode(name));
        shadowOf(app.getContentResolver()).registerInputStreamSupplier(adresse,
                () -> new ByteArrayInputStream(inhalt.getBytes(StandardCharsets.UTF_8)));
        return adresse;
    }

    private static void gewaehlt(KiActivity a, Uri... adressen) {
        ShadowActivity.IntentForResult anfrage = shadowOf(a).getNextStartedActivityForResult();
        assertEquals(Intent.ACTION_CHOOSER, anfrage.intent.getAction());
        Intent antwort = new Intent();
        if (adressen.length == 1) {
            antwort.setData(adressen[0]);
        } else if (adressen.length > 1) {
            ClipData alle = ClipData.newRawUri("", adressen[0]);
            for (int i = 1; i < adressen.length; i++) alle.addItem(new ClipData.Item(adressen[i]));
            antwort.setClipData(alle);
        }
        shadowOf(a).receiveResult(anfrage.intent, adressen.length == 0 ? Activity.RESULT_CANCELED : Activity.RESULT_OK, antwort);
    }

    // ------------------------------------------------------------ Widgets

    @Test
    public void kleinesWidgetHoertSofortZu() {
        int id = widgets.createWidget(KiSpracheWidget.class, R.layout.widget_ki_sprache);
        assertTrue(widgets.getViewFor(id).findViewById(R.id.knopf).performClick());
        Intent start = shadowOf(app).getNextStartedActivity();
        assertEquals(KiActivity.class.getName(), start.getComponent().getClassName());
        assertEquals(KiActivity.SPRACHE, start.getStringExtra(KiActivity.EXTRA_ART));
        assertTrue(server.anfragen.isEmpty());
    }

    @Test
    public void kleinesWidgetIstSoGrossWieEinAppSymbol() {
        int id = widgets.createWidget(KiSpracheWidget.class, R.layout.widget_ki_sprache);
        float d = app.getResources().getDisplayMetrics().density;
        View symbol = Hilfe.aufbauen(app, id, 85, 110).findViewById(R.id.symbol);
        assertEquals(Math.round(60 * d), symbol.getWidth());
        assertEquals(Math.round(60 * d), symbol.getHeight());
        // enges Raster: kleiner, aber rund
        View eng = Hilfe.aufbauen(app, id, 50, 70).findViewById(R.id.symbol);
        assertEquals(eng.getWidth(), eng.getHeight(), 1);
        assertTrue(eng.getWidth() <= Math.round(50 * d));
    }

    @Test
    public void jederKnopfDesGrossenWidgetsTutDasSeine() {
        int id = widgets.createWidget(KiWidget.class, R.layout.widget_ki);
        int[] knoepfe = {R.id.feld, R.id.anhaengen, R.id.diktieren};
        String[] arten = {KiActivity.TEXT, KiActivity.ANHANG, KiActivity.SPRACHE};
        for (int i = 0; i < knoepfe.length; i++) {
            assertTrue(widgets.getViewFor(id).findViewById(knoepfe[i]).performClick());
            Intent start = shadowOf(app).getNextStartedActivity();
            assertEquals(KiActivity.class.getName(), start.getComponent().getClassName());
            assertEquals(arten[i], start.getStringExtra(KiActivity.EXTRA_ART));
        }
        assertTrue(widgets.getViewFor(id).findViewById(R.id.kopf).performClick());
        assertEquals("https://manager.alae.app/app/ki", shadowOf(app).getNextStartedActivity().getDataString());
    }

    @Test
    public void derSchalterGiltImWidgetUndImFenster() {
        int id = widgets.createWidget(KiWidget.class, R.layout.widget_ki);
        Switch schalter = Hilfe.aufbauen(app, id, 330, 180).findViewById(R.id.direkt);
        assertFalse(schalter.isChecked());
        schalter.performClick();
        Hilfe.zustellen(app, new KiWidget());
        assertTrue(KiWidget.direkt(app));
        assertTrue(((Switch) Hilfe.aufbauen(app, id, 330, 180).findViewById(R.id.direkt)).isChecked());

        Switch imFenster = oeffnen(KiActivity.TEXT).get().findViewById(R.id.direkt);
        assertTrue(imFenster.isChecked());
        imFenster.performClick();
        assertFalse(((Switch) Hilfe.aufbauen(app, id, 330, 180).findViewById(R.id.direkt)).isChecked());
    }

    @Test
    public void niedrigOhneKopf() {
        int id = widgets.createWidget(KiWidget.class, R.layout.widget_ki);
        assertEquals(View.VISIBLE, Hilfe.aufbauen(app, id, 330, 180).findViewById(R.id.kopf).getVisibility());
        View niedrig = Hilfe.aufbauen(app, id, 330, 115);
        assertEquals(View.GONE, niedrig.findViewById(R.id.kopf).getVisibility());
        assertTrue(niedrig.findViewById(R.id.feld).getHeight() > 0);
    }

    // ------------------------------------------------------------- Sprache

    @Test
    public void gesagtesGehtOhneWeiterenTippAb() throws Exception {
        ActivityController<KiActivity> c = oeffnen(KiActivity.SPRACHE);
        assertFalse(sichtbar(c.get()));
        gesagt(c, " Setz Milch auf die Einkaufsliste ");
        assertEquals("Setz Milch auf die Einkaufsliste", auftrag().getString("frage"));
        // ohne das grosse Widget gilt der Schalter im Manager
        assertTrue(auftrag().isNull("direkt"));
        // aufgehen darf der Manager erst, wenn dieses Fenster wieder vorne ist
        assertNull(shadowOf(c.get()).getNextStartedActivity());
        c.resume();
        managerOffen(c.get());
    }

    @Test
    public void mitDemGrossenWidgetGiltDessenSchalter() throws Exception {
        widgets.createWidget(KiWidget.class, R.layout.widget_ki);
        KiWidget.setzeDirekt(app, true);
        gesagt(oeffnen(KiActivity.SPRACHE), "Milch");
        assertTrue(auftrag().getBoolean("direkt"));
        KiWidget.setzeDirekt(app, false);
        gesagt(oeffnen(KiActivity.SPRACHE), "Milch");
        assertFalse(auftrag().getBoolean("direkt"));
    }

    @Test
    public void nichtsGesagtSchliesstAlles() throws Exception {
        ActivityController<KiActivity> c = oeffnen(KiActivity.SPRACHE);
        gesagt(c, null);
        assertTrue(c.get().isFinishing());
        assertNull(auftrag());
    }

    @Test
    public void ohneNetzBleibtDasGesagteStehen() throws Exception {
        server.offline = true;
        ActivityController<KiActivity> c = oeffnen(KiActivity.SPRACHE);
        gesagt(c, "Setz Milch auf die Liste");
        KiActivity a = c.resume().get();
        assertFalse(a.isFinishing());
        assertTrue(sichtbar(a));
        assertEquals(app.getString(R.string.ki_kein_netz), meldung(a));
        assertEquals("Setz Milch auf die Liste", ((EditText) a.findViewById(R.id.text)).getText().toString());
        server.offline = false;
        assertTrue(a.findViewById(R.id.senden).performClick());
        managerOffen(a);
    }

    @Test
    public void imFensterDiktierenErgaenztDenText() throws Exception {
        ActivityController<KiActivity> c = oeffnen(KiActivity.TEXT);
        KiActivity a = c.get();
        EditText feld = a.findViewById(R.id.text);
        feld.setText("Bitte ");
        feld.setSelection(feld.length());
        a.findViewById(R.id.diktieren).performClick();
        gesagt(c, "Brot kaufen");
        c.resume();
        assertEquals("Bitte Brot kaufen", ((EditText) a.findViewById(R.id.text)).getText().toString());
        // Hier sieht man den Text und schickt ihn selbst ab.
        assertNull(auftrag());
        assertFalse(a.isFinishing());
    }

    /** Ein Telefon ohne die Spracheingabe von Google. */
    public static class OhneSprache extends KiActivity {
        @Override
        public void startActivityForResult(Intent intent, int anfrage, Bundle optionen) {
            throw new ActivityNotFoundException();
        }
    }

    @Test
    public void ohneSpracheingabeKannManTippen() {
        KiActivity a = Robolectric.buildActivity(OhneSprache.class,
                new Intent().putExtra(KiActivity.EXTRA_ART, KiActivity.SPRACHE)).setup().get();
        assertTrue(sichtbar(a));
        assertEquals(app.getString(R.string.ki_ohne_sprache), meldung(a));
    }

    // -------------------------------------------------------------- Tippen

    @Test
    public void getipptesMitDemSchalterImFenster() throws Exception {
        KiActivity a = oeffnen(KiActivity.TEXT).get();
        assertTrue(sichtbar(a));
        a.findViewById(R.id.senden).performClick();
        assertNull("Leer geht nichts ab", auftrag());
        ((EditText) a.findViewById(R.id.text)).setText("Welche Rechnungen sind offen?\n");
        a.findViewById(R.id.direkt).performClick();
        a.findViewById(R.id.senden).performClick();
        assertEquals("Welche Rechnungen sind offen?", auftrag().getString("frage"));
        assertTrue(auftrag().getBoolean("direkt"));
        managerOffen(a);
    }

    @Test
    public void ohneVerbindungZuerstVerbinden() {
        Hilfe.vorbereiten(app, false);
        KiActivity a = oeffnen(KiActivity.SPRACHE).get();
        assertTrue(a.isFinishing());
        assertEquals(app.getString(R.string.zuerst_verbinden), ShadowToast.getTextOfLatestToast());
        assertEquals(StartActivity.AKTION_VERBINDEN, shadowOf(app).getNextStartedActivity().getAction());
    }

    @Test
    public void imManagerGetrennt() {
        Verbindung.speichern(app, "ein-alter-schluessel-0123456789", "Test");
        KiActivity a = oeffnen(KiActivity.TEXT).get();
        ((EditText) a.findViewById(R.id.text)).setText("Milch");
        a.findViewById(R.id.senden).performClick();
        assertFalse(Verbindung.verbunden(app));
        assertTrue(a.isFinishing());
        assertEquals(StartActivity.AKTION_VERBINDEN, shadowOf(a).getNextStartedActivity().getAction());
    }

    // ------------------------------------------------------------- Dateien

    @Test
    public void dateienGehenMitDemAuftragMit() throws Exception {
        KiActivity a = oeffnen(KiActivity.ANHANG).get();
        assertFalse(sichtbar(a));
        gewaehlt(a, datei("Rechnung \"Zahnarzt\".pdf", "%PDF-Inhalt"), datei("notiz.txt", "Grüsse"), datei("weg.txt", "weg"));
        assertTrue(sichtbar(a));
        assertEquals(3, angehaengt(a).size());
        ViewGroup liste = a.findViewById(R.id.dateien);
        assertTrue(liste.getChildAt(2).findViewById(R.id.weg).performClick());
        assertEquals(List.of("Rechnung \"Zahnarzt\".pdf", "notiz.txt"), angehaengt(a));

        // auch ohne Text: Der Server legt sie dann ab
        a.findViewById(R.id.senden).performClick();
        assertEquals(2, server.hochgeladen.size());
        assertTrue(server.hochgeladen.get(0).contains("name=\"datei\"; filename=\"Rechnung 'Zahnarzt'.pdf\""));
        assertTrue(server.hochgeladen.get(0).contains("%PDF-Inhalt"));
        assertTrue(server.hochgeladen.get(1).contains("Grüsse"));
        assertEquals("", auftrag().getString("frage"));
        managerOffen(a);
    }

    @Test
    public void nichtsGewaehltSchliesstAlles() {
        KiActivity a = oeffnen(KiActivity.ANHANG).get();
        gewaehlt(a);
        assertTrue(a.isFinishing());
    }

    @Test
    public void einFotoAusDerKamera() throws Exception {
        KiActivity a = oeffnen(KiActivity.ANHANG).get();
        ShadowActivity.IntentForResult anfrage = shadowOf(a).getNextStartedActivityForResult();
        Intent kamera = (Intent) anfrage.intent.getParcelableArrayExtra(Intent.EXTRA_INITIAL_INTENTS)[0];
        assertEquals(MediaStore.ACTION_IMAGE_CAPTURE, kamera.getAction());
        Uri ziel = kamera.getParcelableExtra(MediaStore.EXTRA_OUTPUT);
        assertTrue((kamera.getFlags() & Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != 0);
        // Die Kamera schreibt in unsere Datei und meldet nichts zurück.
        Files.write(new File(app.getCacheDir(), "ki/" + ziel.getLastPathSegment()).toPath(), new byte[] {1, 2, 3});
        shadowOf(a).receiveResult(anfrage.intent, Activity.RESULT_OK, null);
        assertEquals(1, angehaengt(a).size());
        assertTrue(angehaengt(a).get(0).matches("Foto \\d{4}-\\d\\d-\\d\\d \\d\\d\\.\\d\\d\\.\\d\\d\\.jpg"));
        a.findViewById(R.id.senden).performClick();
        assertTrue(server.hochgeladen.get(0).contains("Content-Type: image/jpeg"));
        managerOffen(a);
    }

    @Test
    public void einZweiterVersuchSchicktDieDateiNichtNochmals() throws Exception {
        KiActivity a = oeffnen(KiActivity.ANHANG).get();
        gewaehlt(a, datei("eins.txt", "eins"));
        a.findViewById(R.id.anhaengen).performClick();
        Uri archiv = datei("zwei.zip", "zwei");
        shadowOf(android.webkit.MimeTypeMap.getSingleton()).addExtensionMimeTypeMapping("zip", "application/zip");
        gewaehlt(a, archiv);
        a.findViewById(R.id.senden).performClick();
        assertEquals("Dateityp wird nicht unterstützt.", meldung(a));
        assertEquals(List.of("zwei.zip"), angehaengt(a));
        ((ViewGroup) a.findViewById(R.id.dateien)).getChildAt(0).findViewById(R.id.weg).performClick();
        a.findViewById(R.id.senden).performClick();
        assertNull("Ohne Text und Datei geht nichts ab", auftrag());
        ((EditText) a.findViewById(R.id.text)).setText("Bitte ablegen");
        a.findViewById(R.id.senden).performClick();
        assertEquals(1, server.hochgeladen.size());
        managerOffen(a);
    }

    @Test
    public void unlesbaresWirdGemeldet() {
        KiActivity a = oeffnen(KiActivity.TEXT).get();
        a.findViewById(R.id.anhaengen).performClick();
        Uri kaputt = Uri.parse("content://dateien/kaputt.pdf");
        shadowOf(app.getContentResolver()).registerInputStreamSupplier(kaputt, () -> new java.io.InputStream() {
            @Override
            public int read() throws IOException {
                throw new IOException("weg");
            }
        });
        gewaehlt(a, kaputt);
        assertEquals(app.getString(R.string.ki_datei_unlesbar, "kaputt.pdf"), meldung(a));
        assertTrue(angehaengt(a).isEmpty());
    }

    @Test
    public void hoechstensZehnDateien() {
        KiActivity a = oeffnen(KiActivity.ANHANG).get();
        Uri[] viele = new Uri[12];
        for (int i = 0; i < viele.length; i++) viele[i] = datei("d" + i + ".txt", "x");
        gewaehlt(a, viele);
        assertEquals(10, angehaengt(a).size());
        assertEquals(app.getString(R.string.ki_zu_viele, 10), meldung(a));
    }

    // ------------------------------------------------------------- Teilen

    /** Wie das Teilen-Menü die App öffnet. */
    private ActivityController<KiActivity> teilen(Intent geteilt) {
        List<ResolveInfo> ziele = app.getPackageManager().queryIntentActivities(new Intent(geteilt).setComponent(null), 0);
        assertEquals("Steht nicht im Teilen-Menü: " + geteilt.getType(), 1, ziele.size());
        assertEquals("Manager KI Assistent", ziele.get(0).loadLabel(app.getPackageManager()).toString());
        geteilt.setClassName(app, ziele.get(0).activityInfo.name);
        return Robolectric.buildActivity(KiActivity.class, geteilt).setup();
    }

    @Test
    public void einGeteiltesPdfMitAuftrag() throws Exception {
        Intent geteilt = new Intent(Intent.ACTION_SEND).setType("application/pdf")
                .putExtra(Intent.EXTRA_STREAM, datei("Rechnung.pdf", "%PDF-Inhalt"))
                .putExtra(Intent.EXTRA_TEXT, "Gesendet mit der App XY")
                // Auch wer das mitschickt, bekommt kein offenes Mikrofon.
                .putExtra(KiActivity.EXTRA_ART, KiActivity.SPRACHE);
        ActivityController<KiActivity> c = teilen(geteilt);
        KiActivity a = c.get();
        assertTrue(sichtbar(a));
        assertNull(shadowOf(a).getNextStartedActivityForResult());
        assertEquals(List.of("Rechnung.pdf"), angehaengt(a));
        assertNull(meldung(a));
        assertEquals("", ((EditText) a.findViewById(R.id.text)).getText().toString());

        a.findViewById(R.id.diktieren).performClick();
        gesagt(c, "Leg das als Rechnung ab");
        c.resume();
        a.findViewById(R.id.senden).performClick();
        assertTrue(server.hochgeladen.get(0).contains("%PDF-Inhalt"));
        assertEquals("Leg das als Rechnung ab", auftrag().getString("frage"));
        managerOffen(a);
    }

    @Test
    public void mehrereGeteilteDateien() {
        ArrayList<Uri> alle = new ArrayList<>(List.of(datei("a.jpg", "a"), datei("b.pdf", "b")));
        KiActivity a = teilen(new Intent(Intent.ACTION_SEND_MULTIPLE).setType("*/*")
                .putParcelableArrayListExtra(Intent.EXTRA_STREAM, alle)).get();
        assertEquals(List.of("a.jpg", "b.pdf"), angehaengt(a));
    }

    @Test
    public void geteilterTextStehtUnterDemAuftrag() throws Exception {
        ActivityController<KiActivity> c = teilen(new Intent(Intent.ACTION_SEND).setType("text/plain")
                .putExtra(Intent.EXTRA_SUBJECT, "Lasagne").putExtra(Intent.EXTRA_TEXT, "https://beispiel.ch/lasagne"));
        KiActivity a = c.get();
        a.findViewById(R.id.diktieren).performClick();
        gesagt(c, "Speichere das als Notiz");
        c.resume();
        a.findViewById(R.id.senden).performClick();
        assertEquals("Speichere das als Notiz\n\nLasagne\nhttps://beispiel.ch/lasagne", auftrag().getString("frage"));
    }

    @Test
    public void gibtKeineEigenenDateienHeraus() throws Exception {
        File geheim = new File(app.getCacheDir(), "ki/geheim.txt");
        geheim.getParentFile().mkdirs();
        Files.write(geheim.toPath(), new byte[] {1});
        Uri eigene = FileProvider.getUriForFile(app, app.getString(R.string.datei_anbieter), geheim);
        for (Uri adresse : new Uri[] {eigene, Uri.fromFile(geheim)}) {
            KiActivity a = teilen(new Intent(Intent.ACTION_SEND).setType("text/plain")
                    .putExtra(Intent.EXTRA_STREAM, adresse)).get();
            assertTrue(angehaengt(a).isEmpty());
            assertEquals(app.getString(R.string.ki_datei_unlesbar, "Datei"), meldung(a));
        }
    }

    /** Wer schon sendet, während die Datei noch kopiert wird, schickt den Auftrag nicht ohne sie. */
    @Test
    public void sendetErstWennDieDateiDaIst() throws Exception {
        for (boolean lesbar : new boolean[] {true, false}) {
            List<Runnable> spaeter = new ArrayList<>();
            KiActivity.arbeit = spaeter::add;
            Uri adresse = datei("gross-" + lesbar + ".pdf", "Inhalt");
            if (!lesbar) adresse = Uri.fromFile(new File("/gibt/es/nicht.pdf"));
            KiActivity a = teilen(new Intent(Intent.ACTION_SEND).setType("application/pdf")
                    .putExtra(Intent.EXTRA_STREAM, adresse)).get();
            assertEquals(app.getString(R.string.ki_liest), meldung(a));
            ((EditText) a.findViewById(R.id.text)).setText("Bitte ablegen");
            a.findViewById(R.id.senden).performClick();
            server.anfragen.clear();
            while (!spaeter.isEmpty()) spaeter.remove(0).run();
            if (lesbar) {
                assertEquals(1, server.hochgeladen.size());
                managerOffen(a);
            } else {
                assertNull(auftrag());
                assertTrue(a.findViewById(R.id.senden).isEnabled());
                assertFalse(a.isFinishing());
            }
        }
    }

    /** Während die Kamera offen ist, beendet Android die App im Hintergrund oft. */
    @Test
    public void ueberstehtEinenNeuaufbau() {
        ActivityController<KiActivity> c = oeffnen(KiActivity.ANHANG);
        gewaehlt(c.get(), datei("bleibt.txt", "Inhalt"));
        ((EditText) c.get().findViewById(R.id.text)).setText("Bitte ablegen");
        KiActivity neu = c.recreate().get();
        assertEquals(List.of("bleibt.txt"), angehaengt(neu));
        assertTrue(sichtbar(neu));
        assertNull("Die Auswahl geht nicht nochmals auf", shadowOf(neu).getNextStartedActivityForResult());
        neu.findViewById(R.id.senden).performClick();
        assertTrue(server.hochgeladen.get(0).contains("Inhalt"));
    }

    @Test
    public void raeumtDieKopienWeg() {
        File ordner = new File(app.getCacheDir(), "ki");
        ActivityController<KiActivity> c = oeffnen(KiActivity.ANHANG);
        gewaehlt(c.get(), datei("a.txt", "a"));
        assertEquals(1, ordner.list().length);
        c.get().finish();
        c.pause().stop().destroy();
        assertEquals(0, ordner.list().length);
    }
}
