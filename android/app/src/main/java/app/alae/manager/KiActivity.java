package app.alae.manager;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.speech.RecognizerIntent;
import android.text.Editable;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.MimeTypeMap;
import android.widget.EditText;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/**
 * Ein Auftrag an den KI Assistenten, vom Startbildschirm oder aus dem
 * Teilen-Menü einer anderen App: getippt, gesprochen oder mit Dateien.
 *
 * Diese App führt nichts aus und zeigt keine Antwort. Sie gibt Dateien und
 * Text beim Server ab und öffnet den Manager mit der Kennung des Auftrags; dort
 * stellt ihn die Web-App mit der Anmeldung der Person. Der Schlüssel der
 * Widgets kann damit weiterhin weder Dokumente noch Finanzen lesen
 * (apps/api/src/ki/auftraege.ts).
 */
public class KiActivity extends Activity {
    static final String EXTRA_ART = "app.alae.manager.KI_ART";
    /** Das Fenster mit der Tastatur. */
    static final String TEXT = "text";
    /** Sofort zuhören. Was man sagt, geht ohne weiteren Tipp ab. */
    static final String SPRACHE = "sprache";
    /** Zuerst eine Datei wählen oder fotografieren. */
    static final String ANHANG = "anhang";

    /** Aus dem Teilen-Menü: das Fenster mit dem, was die andere App mitgibt. */
    private static final String TEILEN = "teilen";

    static final int ANFRAGE_SPRACHE = 1;
    static final int ANFRAGE_DATEI = 2;

    /** Wie im Server: KI_DATEIEN_JE_FRAGE und MAX_UPLOAD_BYTES. */
    static final int MAX_DATEIEN = 10;
    private static final long MAX_BYTES = 50L * 1024 * 1024;

    private static final String OHNE_TYP = "application/octet-stream";

    private static final String FOTO = "foto";
    private static final String DATEIEN = "dateien";
    private static final String SICHTBAR = "sichtbar";

    /** Eigener Hintergrund: Der Abgleich der Widgets soll einen Auftrag nicht aufhalten. In den Tests direkt. */
    static Executor arbeit = Executors.newSingleThreadExecutor();

    /** Eine angehängte Datei, kopiert in den Zwischenspeicher. */
    private static final class Datei {
        final File kopie;
        final String name;
        final String typ;

        Datei(File kopie, String name, String typ) {
            this.kopie = kopie;
            this.name = name;
            this.typ = typ;
        }
    }

    private final List<Datei> dateien = new ArrayList<>();
    private EditText feld;
    private Switch direkt;
    private TextView meldung;
    /** Wohin die Kamera schreibt, solange die Auswahl offen ist. */
    private File foto;
    private boolean sichtbar;
    private boolean vorne;
    private boolean sendet;
    /** So viele Dateien werden noch kopiert. */
    private int kopiert;
    /** Seit dem letzten Senden kam eine Datei nicht mit. */
    private boolean fehlt;
    /** Die Seite des Managers, die zu öffnen ist, sobald dieses Fenster vorne ist. */
    private Intent weiter;

    @Override
    protected void onCreate(Bundle gespeichert) {
        super.onCreate(gespeichert);
        if (!Verbindung.verbunden(this)) {
            zuerstVerbinden();
            return;
        }
        setContentView(R.layout.eingabe_ki);
        feld = findViewById(R.id.text);
        direkt = findViewById(R.id.direkt);
        meldung = findViewById(R.id.meldung);
        direkt.setChecked(KiWidget.direkt(this));
        direkt.setOnCheckedChangeListener((schalter, ein) -> KiWidget.setzeDirekt(this, ein));
        findViewById(R.id.anhaengen).setOnClickListener(knopf -> dateiWaehlen());
        findViewById(R.id.diktieren).setOnClickListener(knopf -> zuhoeren());
        findViewById(R.id.senden).setOnClickListener(knopf -> senden());

        if (gespeichert != null) {
            // Android hat die App beendet, während die Kamera oder die Auswahl offen war.
            wiederherstellen(gespeichert);
            return;
        }
        String art = art();
        if (SPRACHE.equals(art) || ANHANG.equals(art)) verstecken();
        else zeigen(true);
        if (SPRACHE.equals(art)) zuhoeren();
        if (ANHANG.equals(art)) dateiWaehlen();
        if (TEILEN.equals(art)) geteiltes();
    }

    /** Über das Teilen-Menü darf jede App hierher. Dann zählt nicht, was sie als Art verlangt. */
    private String art() {
        ComponentName ziel = getIntent().getComponent();
        boolean vonHier = ziel != null && ziel.getClassName().equals(getClass().getName());
        return vonHier ? getIntent().getStringExtra(EXTRA_ART) : TEILEN;
    }

    private void zuerstVerbinden() {
        Toast.makeText(this, R.string.zuerst_verbinden, Toast.LENGTH_LONG).show();
        startActivity(new Intent(this, StartActivity.class)
                .setAction(StartActivity.AKTION_VERBINDEN)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        finish();
    }

    // ------------------------------------------------------------ Fenster

    /** Hinter der Spracheingabe soll kein leeres Fenster stehen. */
    private void verstecken() {
        sichtbar = false;
        deckkraft(0, 0);
    }

    /** Über die Deckkraft: Die Sichtbarkeit der Ansicht setzt Android beim Öffnen selbst zurück. */
    private void deckkraft(float fenster, float abdunkeln) {
        WindowManager.LayoutParams p = getWindow().getAttributes();
        p.alpha = fenster;
        p.dimAmount = abdunkeln;
        getWindow().setAttributes(p);
    }

    private void zeigen(boolean tastatur) {
        if (!sichtbar) {
            sichtbar = true;
            deckkraft(1, 0.5f);
        }
        feld.requestFocus();
        if (tastatur) {
            getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
                    | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        }
    }

    private void melde(String text) {
        meldung.setText(text);
        meldung.setVisibility(text == null ? View.GONE : View.VISIBLE);
    }

    private boolean leer() {
        return feld.getText().toString().trim().isEmpty() && dateien.isEmpty();
    }

    @Override
    protected void onResume() {
        super.onResume();
        vorne = true;
        if (weiter != null) oeffnen(weiter);
    }

    @Override
    protected void onPause() {
        vorne = false;
        super.onPause();
    }

    @Override
    protected void onSaveInstanceState(Bundle stand) {
        super.onSaveInstanceState(stand);
        if (feld == null) return;
        ArrayList<String> angehaengt = new ArrayList<>();
        for (Datei d : dateien) {
            angehaengt.add(d.kopie.getPath());
            angehaengt.add(d.name);
            angehaengt.add(d.typ);
        }
        stand.putStringArrayList(DATEIEN, angehaengt);
        stand.putString(FOTO, foto == null ? null : foto.getPath());
        stand.putBoolean(SICHTBAR, sichtbar);
    }

    private void wiederherstellen(Bundle stand) {
        ArrayList<String> angehaengt = stand.getStringArrayList(DATEIEN);
        for (int i = 0; angehaengt != null && i + 2 < angehaengt.size(); i += 3) {
            File kopie = new File(angehaengt.get(i));
            if (kopie.exists()) dateien.add(new Datei(kopie, angehaengt.get(i + 1), angehaengt.get(i + 2)));
        }
        String pfad = stand.getString(FOTO);
        foto = pfad == null ? null : new File(pfad);
        zeigeDateien();
        if (stand.getBoolean(SICHTBAR)) zeigen(false);
        else verstecken();
    }

    @Override
    protected void onDestroy() {
        // Nur beim echten Schliessen: Nach einem Neuaufbau braucht es die Kopien noch.
        if (isFinishing()) {
            for (Datei d : dateien) loeschen(d.kopie);
            if (foto != null) loeschen(foto);
        }
        super.onDestroy();
    }

    @Override
    protected void onActivityResult(int anfrage, int ergebnis, Intent daten) {
        super.onActivityResult(anfrage, ergebnis, daten);
        if (feld == null) return;
        if (anfrage == ANFRAGE_SPRACHE) gehoert(ergebnis == RESULT_OK ? daten : null);
        if (anfrage == ANFRAGE_DATEI) gewaehlt(ergebnis == RESULT_OK, daten);
    }

    // ------------------------------------------------------------ Sprache

    /** Die Spracheingabe des Telefons: Sie hört zu und liefert nur den Text. Eine Erlaubnis braucht es dafür nicht. */
    private void zuhoeren() {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "de-CH")
                .putExtra(RecognizerIntent.EXTRA_PROMPT, getString(R.string.ki_frage))
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        try {
            startActivityForResult(i, ANFRAGE_SPRACHE);
        } catch (ActivityNotFoundException e) {
            zeigen(true);
            melde(getString(R.string.ki_ohne_sprache));
        }
    }

    private void gehoert(Intent daten) {
        ArrayList<String> texte = daten == null ? null
                : daten.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        String gesagt = texte == null || texte.isEmpty() ? "" : texte.get(0).trim();
        if (!gesagt.isEmpty()) einfuegen(gesagt);
        if (sichtbar) return;
        // Direkt vom Widget: Gesagtes geht gleich ab, ein Abbruch schliesst alles.
        if (gesagt.isEmpty()) {
            finish();
            return;
        }
        // Gezeigt wird der Schalter hier niemandem. Ohne das grosse Widget gilt der im Manager.
        Boolean soll = KiWidget.ids(this).length > 0 ? KiWidget.direkt(this) : null;
        zeigen(false);
        senden(soll);
    }

    /** Dort, wo der Cursor steht: Nach einem geteilten Text ist das davor. */
    private void einfuegen(String gesagt) {
        Editable text = feld.getText();
        int von = Math.max(0, Math.min(feld.getSelectionStart(), feld.getSelectionEnd()));
        int bis = Math.max(von, Math.max(feld.getSelectionStart(), feld.getSelectionEnd()));
        boolean anWort = von > 0 && !Character.isWhitespace(text.charAt(von - 1));
        boolean vorWort = bis < text.length() && !Character.isWhitespace(text.charAt(bis));
        text.replace(von, bis, (anWort ? " " : "") + gesagt + (vorWort ? " " : ""));
    }

    // ------------------------------------------------------------- Teilen

    private void geteiltes() {
        Intent i = getIntent();
        List<Uri> adressen = new ArrayList<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())) {
            ArrayList<Uri> alle = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (alle != null) adressen.addAll(alle);
        } else {
            adressen.add(i.getParcelableExtra(Intent.EXTRA_STREAM));
        }
        adressen.removeIf(adresse -> adresse == null);
        if (!adressen.isEmpty()) {
            // Der Text daneben ist fast immer nur der Name der Datei oder ein Gruss der App.
            kopiereAlle(adressen);
            return;
        }
        String titel = i.getStringExtra(Intent.EXTRA_SUBJECT);
        CharSequence text = i.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String alles = ((titel == null ? "" : titel + "\n") + (text == null ? "" : text)).trim();
        if (alles.isEmpty()) return;
        // Davor ist Platz für den Auftrag.
        feld.setText("\n\n" + alles);
        feld.setSelection(0);
    }

    // ------------------------------------------------------------ Dateien

    private File ordner() throws IOException {
        File o = new File(getCacheDir(), "ki");
        if (!o.isDirectory() && !o.mkdirs()) throw new IOException("Kein Platz im Zwischenspeicher");
        return o;
    }

    private static void loeschen(File datei) {
        if (datei.exists() && !datei.delete()) datei.deleteOnExit();
    }

    /** Die Auswahl des Telefons, mit der Kamera als weiterer Möglichkeit. */
    private void dateiWaehlen() {
        Intent auswahl = new Intent(Intent.ACTION_GET_CONTENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        Intent fragen = Intent.createChooser(auswahl, getString(R.string.ki_anhaengen));
        try {
            foto = new File(ordner(), UUID.randomUUID() + ".jpg");
            Uri ziel = FileProvider.getUriForFile(this, getString(R.string.datei_anbieter), foto);
            Intent kamera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE)
                    .putExtra(MediaStore.EXTRA_OUTPUT, ziel)
                    .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            kamera.setClipData(ClipData.newRawUri("", ziel));
            fragen.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] {kamera});
        } catch (IOException e) {
            // Ohne Platz für ein Foto bleibt die Auswahl der Dateien.
            foto = null;
        }
        startActivityForResult(fragen, ANFRAGE_DATEI);
    }

    private void gewaehlt(boolean ok, Intent daten) {
        File aufnahme = foto;
        foto = null;
        List<Uri> adressen = new ArrayList<>();
        ClipData mehrere = daten == null ? null : daten.getClipData();
        if (ok && mehrere != null) {
            for (int i = 0; i < mehrere.getItemCount(); i++) {
                if (mehrere.getItemAt(i).getUri() != null) adressen.add(mehrere.getItemAt(i).getUri());
            }
        } else if (ok && daten != null && daten.getData() != null) {
            adressen.add(daten.getData());
        }

        // Die Kamera meldet ihr Foto nicht zurück. Sie schreibt nur die Datei.
        boolean fotografiert = ok && adressen.isEmpty() && aufnahme != null && aufnahme.length() > 0;
        if (aufnahme != null && !fotografiert) loeschen(aufnahme);
        if (!sichtbar && adressen.isEmpty() && !fotografiert) {
            finish();
            return;
        }
        zeigen(true);
        melde(null);
        if (fotografiert) {
            String zeit = new SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.ROOT).format(new Date());
            nimmAuf(new Datei(aufnahme, getString(R.string.ki_foto, zeit), "image/jpeg"));
        }
        kopiereAlle(adressen);
    }

    /** Gleich kopieren: Später kommt die App an eine Datei aus Drive vielleicht nicht mehr heran. */
    private void kopiereAlle(List<Uri> adressen) {
        if (adressen.isEmpty()) return;
        melde(getString(R.string.ki_liest));
        kopiert += adressen.size();
        for (Uri adresse : adressen) {
            arbeit.execute(() -> {
                String fehler = kopieren(adresse);
                runOnUiThread(() -> {
                    kopiert--;
                    if (fehler != null) nichtDabei(fehler);
                    else if (kopiert == 0 && !fehlt && !sendet) melde(null);
                });
            });
        }
    }

    private void nichtDabei(String grund) {
        fehlt = true;
        melde(grund);
    }

    private void nimmAuf(Datei datei) {
        if (isDestroyed() || dateien.size() >= MAX_DATEIEN) {
            loeschen(datei.kopie);
            if (!isDestroyed()) nichtDabei(getString(R.string.ki_zu_viele, MAX_DATEIEN));
            return;
        }
        dateien.add(datei);
        zeigeDateien();
    }

    /** @return was schiefging, oder null */
    private String kopieren(Uri adresse) {
        // Eine andere App soll uns nicht unsere eigenen Dateien unterschieben, etwa den Schlüssel.
        if (!ContentResolver.SCHEME_CONTENT.equals(adresse.getScheme())
                || getString(R.string.datei_anbieter).equals(adresse.getAuthority())) {
            return getString(R.string.ki_datei_unlesbar, "Datei");
        }
        String name = nameVon(adresse);
        File ziel = null;
        try {
            ziel = new File(ordner(), UUID.randomUUID().toString());
            boolean passt = kopiere(adresse, ziel);
            if (passt) {
                Datei datei = new Datei(ziel, name, typVon(adresse, name));
                runOnUiThread(() -> nimmAuf(datei));
                return null;
            }
            loeschen(ziel);
            return getString(R.string.ki_datei_gross, name);
        } catch (IOException | RuntimeException e) {
            if (ziel != null) loeschen(ziel);
            return getString(R.string.ki_datei_unlesbar, name);
        }
    }

    /** @return false, wenn die Datei zu gross ist */
    private boolean kopiere(Uri adresse, File ziel) throws IOException {
        try (InputStream ein = getContentResolver().openInputStream(adresse);
             OutputStream aus = new FileOutputStream(ziel)) {
            if (ein == null) throw new IOException("Nichts zu lesen");
            byte[] block = new byte[64 * 1024];
            long summe = 0;
            int n;
            while ((n = ein.read(block)) > 0) {
                summe += n;
                if (summe > MAX_BYTES) return false;
                aus.write(block, 0, n);
            }
            return true;
        }
    }

    private String nameVon(Uri adresse) {
        try (Cursor c = getContentResolver().query(adresse, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        } catch (RuntimeException e) {
            // Nicht jeder Anbieter kennt Namen.
        }
        String letzter = adresse.getLastPathSegment();
        return letzter == null || letzter.isEmpty() ? "Datei" : letzter;
    }

    private String typVon(Uri adresse, String name) {
        String typ = getContentResolver().getType(adresse);
        if (typ != null && !typ.endsWith("/*") && !typ.equals(OHNE_TYP)) return typ;
        int punkt = name.lastIndexOf('.');
        String vomNamen = punkt < 0 ? null : MimeTypeMap.getSingleton()
                .getMimeTypeFromExtension(name.substring(punkt + 1).toLowerCase(Locale.ROOT));
        return vomNamen == null ? OHNE_TYP : vomNamen;
    }

    private void zeigeDateien() {
        ViewGroup liste = findViewById(R.id.dateien);
        liste.removeAllViews();
        for (Datei d : dateien) {
            View zeile = LayoutInflater.from(this).inflate(R.layout.zeile_datei, liste, false);
            ((TextView) zeile.findViewById(R.id.name)).setText(d.name);
            View weg = zeile.findViewById(R.id.weg);
            weg.setContentDescription(getString(R.string.ki_datei_weg, d.name));
            weg.setEnabled(!sendet);
            weg.setOnClickListener(knopf -> {
                dateien.remove(d);
                loeschen(d.kopie);
                zeigeDateien();
            });
            liste.addView(zeile);
        }
    }

    // ------------------------------------------------------------- Senden

    private void senden() {
        if (!leer() || kopiert > 0) senden((Boolean) direkt.isChecked());
    }

    /** @param soll ob direkt ausgeführt wird; null: wie im Manager eingestellt */
    private void senden(Boolean soll) {
        String frage = feld.getText().toString().trim();
        fehlt = false;
        sperren(true);
        melde(getString(R.string.ki_sendet));
        // Zuerst fertig kopieren: Beides läuft nacheinander im selben Hintergrund.
        arbeit.execute(() -> runOnUiThread(() -> {
            if (fehlt) {
                // Ohne die Datei wäre es ein anderer Auftrag. Der Grund steht schon da.
                sperren(false);
                return;
            }
            List<Datei> alle = new ArrayList<>(dateien);
            arbeit.execute(() -> abgeben(frage, soll, alle));
        }));
    }

    private void abgeben(String frage, Boolean soll, List<Datei> alle) {
        try {
            for (Datei d : alle) {
                Formular f = new Formular().datei("datei", d.name, d.typ, d.kopie);
                if (d.typ.startsWith("image/")) {
                    for (byte[] bild : KiBild.fassungen(d.kopie)) f.daten("bild", "bild.jpg", "image/jpeg", bild);
                }
                Api.hochladen(this, "/api/widget/ki/dateien", f);
                // Liegt schon beim Server: Ein zweiter Versuch schickt sie nicht nochmals.
                runOnUiThread(() -> {
                    dateien.remove(d);
                    loeschen(d.kopie);
                    zeigeDateien();
                });
            }
            JSONObject auftrag = new JSONObject().put("frage", frage)
                    .put("direkt", soll == null ? JSONObject.NULL : soll);
            String id = Api.aufrufen(this, "POST", "/api/widget/ki/auftraege", auftrag, true).getString("id");
            Intent seite = Oeffnen.seite(this, "ki?auftrag=" + Uri.encode(id));
            runOnUiThread(() -> oeffnen(seite));
        } catch (Api.NichtVerbunden e) {
            // Im Manager getrennt.
            Verbindung.trennen(this);
            Abgleich.zeichnen(this);
            runOnUiThread(this::zuerstVerbinden);
        } catch (Api.Abgelehnt e) {
            gescheitert(e.getMessage());
        } catch (IOException e) {
            gescheitert(getString(R.string.ki_kein_netz));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private void gescheitert(String grund) {
        runOnUiThread(() -> {
            sperren(false);
            zeigen(false);
            melde(grund);
        });
    }

    /** Android lässt eine App nur eine Seite öffnen, wenn sie vorne ist. Sonst geschieht es beim Zurückkommen. */
    private void oeffnen(Intent seite) {
        weiter = seite;
        if (!vorne) return;
        weiter = null;
        startActivity(seite);
        finish();
    }

    private void sperren(boolean zu) {
        sendet = zu;
        for (int id : new int[] {R.id.text, R.id.anhaengen, R.id.diktieren, R.id.direkt, R.id.senden}) {
            findViewById(id).setEnabled(!zu);
        }
        findViewById(R.id.senden).setAlpha(zu ? 0.5f : 1);
        zeigeDateien();
    }
}
