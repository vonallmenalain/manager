import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core'

/**
 * Zeitstempel werden als ISO-8601-Text gespeichert, nicht als Unix-Zahl.
 * Kostet ein paar Bytes, macht die Datenbankdatei aber direkt lesbar –
 * bei einem selbst gehosteten System, das man notfalls von Hand repariert,
 * ist das den Platz wert.
 */
const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  /** Farbe für Avatar-Initialen, damit auf einen Blick klar ist wer was gemacht hat. */
  color: text('color').notNull().default('#3b82f6'),
  createdAt: text('created_at').notNull().default(now),
  updatedAt: text('updated_at').notNull().default(now),
})

export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    /**
     * Nur der SHA-256-Hash des Tokens liegt in der Datenbank. Wer die DB-Datei
     * in die Hand bekommt, kann sich damit nicht als jemand anderes ausgeben.
     */
    tokenHash: text('token_hash').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull().default(now),
    lastSeenAt: text('last_seen_at').notNull().default(now),
    /** Hilft beim Aufräumen: 'Pixel 8, Chrome' ist verständlicher als eine ID. */
    userAgent: text('user_agent'),
  },
  (table) => [
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ],
)

export type Session = typeof sessions.$inferSelect

export const categories = sqliteTable(
  'categories',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    icon: text('icon').notNull().default('folder'),
    sortOrder: integer('sort_order').notNull().default(100),
    /**
     * Zu welcher Sammlung die Kategorie gehört: 'manager' oder 'docbase'.
     * Der Haushalt und die medizinische Sammlung führen getrennte Listen.
     */
    bereich: text('bereich').notNull().default('manager'),
    /**
     * Die Hauptkategorie, unter der diese steht – null bei einer
     * Hauptkategorie. Genau zwei Ebenen: Eine Unterkategorie darf selbst keine
     * Kinder haben, das prüft die Route beim Anlegen.
     *
     * `cascade`: Verschwindet die Hauptkategorie, verschwinden ihre
     * Unterkategorien mit. Alles andere hinterliesse Kategorien, die auf eine
     * Zeile zeigen, die es nicht mehr gibt – und die Dokumente darin lägen in
     * einer Schublade ohne Schrank.
     */
    parentId: text('parent_id').references((): AnySQLiteColumn => categories.id, {
      onDelete: 'cascade',
    }),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => [
    // Eindeutig je Bereich und Hauptkategorie: „Sonstiges" gibt es im Haushalt
    // und in der DocBase, und „Medikamente" darf unter „Notfall" wie unter
    // „Alltag" stehen – das sind verschiedene Schubladen.
    //
    // Auf oberster Ebene ist parent_id NULL, und SQLite hält zwei NULL für
    // verschieden – dort greift dieser Index also nicht. Die Prüfung, die
    // wirklich zählt, steht ohnehin in findCategoryByName: Sie vergleicht
    // vereinheitlicht und fängt damit auch „Kinder" gegen „kinder" ab, was ein
    // Datenbankindex nie täte.
    uniqueIndex('categories_bereich_parent_name_idx').on(
      table.bereich,
      table.parentId,
      table.name,
    ),
    index('categories_parent_idx').on(table.parentId),
  ],
)

export type Category = typeof categories.$inferSelect

export const documents = sqliteTable(
  'documents',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    /**
     * Pfad relativ zu STORAGE_DIR. Absolut wäre er nach jedem Umzug der
     * Ablage falsch – so genügt es, eine Umgebungsvariable zu ändern.
     */
    storagePath: text('storage_path').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    /** Erkennt Doppel-Uploads, bevor zwei Exemplare derselben Rechnung entstehen. */
    sha256: text('sha256').notNull(),

    uploadedBy: text('uploaded_by')
      .notNull()
      .references(() => users.id),
    uploadedAt: text('uploaded_at').notNull().default(now),

    /**
     * Zu welcher Sammlung das Dokument gehört: 'manager' (der Haushalt) oder
     * 'docbase' (die medizinische Sammlung). Die beiden begegnen einander in
     * der App nirgends; getrennt wird an dieser einen Spalte, während
     * Texterkennung, Vorschau und Papierkorb ein einziger Mechanismus bleiben.
     */
    bereich: text('bereich').notNull().default('manager'),

    /** Datum auf dem Dokument. Beim Upload zunächst das Uploaddatum. */
    docDate: text('doc_date').notNull(),
    categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
    /** null heisst "beide zuständig", nicht "niemand". */
    assignedTo: text('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('pendent'),
    dueDate: text('due_date'),

    amountCents: integer('amount_cents'),
    vendor: text('vendor'),
    notes: text('notes'),

    /**
     * Titel, Absender und Notizen in vereinheitlichter Form: klein
     * geschrieben, Umlaute ausgeschrieben, Akzente entfernt. Nur gegen diese
     * Spalte wird gesucht, damit „PRÄMIE" und „praemie" dasselbe finden.
     */
    searchText: text('search_text').notNull().default(''),

    /**
     * Zustand der Texterkennung – zugleich die Warteschlange. Eine eigene
     * Job-Tabelle wäre hier Ballast: Es gibt genau einen Auftrag pro Dokument,
     * und die Oberfläche muss den Zustand ohnehin am Dokument anzeigen.
     *
     * pending → running → done | failed, dazu 'skipped' für Dateitypen, aus
     * denen sich kein Text gewinnen lässt.
     */
    ocrStatus: text('ocr_status').notNull().default('pending'),
    /** Der erkannte Rohtext, für Textausschnitte in den Suchergebnissen. */
    ocrText: text('ocr_text'),
    /** Wie der Text gewonnen wurde: 'textebene' (schnell) oder 'ocr'. */
    ocrMethod: text('ocr_method'),
    /** Fehlgeschlagene Anläufe. Nach dreien wird nicht weiter versucht. */
    ocrAttempts: integer('ocr_attempts').notNull().default(0),
    ocrError: text('ocr_error'),
    ocrFinishedAt: text('ocr_finished_at'),

    /**
     * Die QR-Codes im Dokument, als JSON (siehe `QrFund` im Shared-Paket) –
     * zugleich die Warteschlange ihrer Suche: `null` heisst „noch nicht
     * nachgesehen", `[]` „nachgesehen, keiner da". So holt der Worker die
     * Dokumente, die schon vor dieser Spalte da waren, von selbst nach.
     */
    qrCodes: text('qr_codes'),

    /** Papierkorb statt echtem Löschen – 30 Tage Gnadenfrist. */
    deletedAt: text('deleted_at'),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => [
    // Jede Liste filtert zuerst danach – der Haushalt sieht nie die DocBase.
    index('documents_bereich_idx').on(table.bereich),
    index('documents_status_idx').on(table.status),
    index('documents_category_idx').on(table.categoryId),
    index('documents_assigned_idx').on(table.assignedTo),
    index('documents_doc_date_idx').on(table.docDate),
    index('documents_sha256_idx').on(table.sha256),
    index('documents_deleted_at_idx').on(table.deletedAt),
    index('documents_search_text_idx').on(table.searchText),
    index('documents_ocr_status_idx').on(table.ocrStatus),
  ],
)

export type DocumentRow = typeof documents.$inferSelect
export type NewDocumentRow = typeof documents.$inferInsert

/**
 * Beantwortet "wer hat wann was hochgeladen" und gibt jedem Dokument eine
 * Verlaufsspur. Bewusst append-only: Einträge werden nie geändert.
 */
export const activity = sqliteTable(
  'activity',
  {
    id: text('id').primaryKey(),
    documentId: text('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    action: text('action').notNull(),
    /** Fertig formulierter deutscher Satz – das UI muss nichts zusammenbauen. */
    summary: text('summary').notNull(),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => [index('activity_document_idx').on(table.documentId, table.createdAt)],
)

export type ActivityRow = typeof activity.$inferSelect

/**
 * Die Abteilungen des Ladens, in der Reihenfolge des Rundgangs.
 *
 * Eine eigene Tabelle statt einer festen Liste im Programmtext: Jeder Laden
 * ist anders angeordnet, und wer „Fertiggerichte" braucht oder die Molkerei
 * zuletzt abläuft, soll das einstellen können, ohne dass jemand die App neu
 * baut. Die Erstausstattung legt die Migration an – danach gehört die Liste
 * dem Haushalt.
 */
export const shoppingSections = sqliteTable(
  'shopping_sections',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /**
     * Kleiner heisst weiter vorn. Die Erstausstattung belegt 10, 20, 30 … –
     * die Lücken dazwischen sind Absicht, damit sich Umsortieren nicht auf
     * jede Zeile auswirkt.
     */
    sortOrder: integer('sort_order').notNull().default(100),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => [index('shopping_sections_sort_idx').on(table.sortOrder, table.name)],
)

export type ShoppingSectionRow = typeof shoppingSections.$inferSelect

/**
 * Einkaufsliste – eine gemeinsame Liste für den ganzen Haushalt.
 *
 * Bewusst ohne Mengeneinheiten und ohne Rezeptverknüpfung: Was man im Laden
 * braucht, ist eine Zeile Text und ein Häkchen.
 */
export const shoppingItems = sqliteTable(
  'shopping_items',
  {
    id: text('id').primaryKey(),
    text: text('text').notNull(),
    /** Vereinheitlicht, um dasselbe Produkt beim nächsten Mal wiederzuerkennen. */
    normalizedText: text('normalized_text').notNull(),
    /**
     * Abteilung im Laden, damit die Liste der Wegführung folgt. Verwiesen wird
     * auf die Kennung und nicht auf den Namen: Eine umbenannte Abteilung
     * bleibt dieselbe Abteilung, samt allem, was darin liegt.
     *
     * Ohne `cascade`: Eine Abteilung wird nie unter ihren Einträgen weggezogen
     * – die Route räumt sie erst um und löscht dann.
     */
    sectionId: text('section_id')
      .notNull()
      .references(() => shoppingSections.id),

    done: integer('done', { mode: 'boolean' }).notNull().default(false),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    doneBy: text('done_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull().default(now),
    doneAt: text('done_at'),
  },
  (table) => [
    index('shopping_done_idx').on(table.done),
    index('shopping_normalized_idx').on(table.normalizedText),
    index('shopping_section_idx').on(table.sectionId),
  ],
)

export type ShoppingItemRow = typeof shoppingItems.$inferSelect

/**
 * Gedächtnis der Einkaufsliste: In welcher Abteilung stand dieser Artikel
 * zuletzt?
 *
 * Bewusst getrennt von den Einträgen selbst. „Erledigte löschen" passiert nach
 * jedem Einkauf – läge die Zuordnung nur an den Einträgen, wäre das Gelernte
 * jedes Mal weg und die Liste würde nie besser werden.
 */
export const shoppingMemory = sqliteTable('shopping_memory', {
  normalizedText: text('normalized_text').primaryKey(),
  /**
   * `cascade`: Verschwindet eine Abteilung doch einmal, ohne dass die Route
   * aufgeräumt hat, ist das Gemerkte wertlos – ein Verweis auf ein Regal, das
   * es nicht mehr gibt, wäre schlimmer als gar keine Erinnerung.
   */
  sectionId: text('section_id')
    .notNull()
    .references(() => shoppingSections.id, { onDelete: 'cascade' }),
  updatedAt: text('updated_at').notNull().default(now),
})

export type ShoppingMemoryRow = typeof shoppingMemory.$inferSelect

/**
 * Notizen. Kurz gehalten – wer eine Gliederung mit Unterseiten braucht,
 * nimmt ein anderes Werkzeug.
 */
export const notes = sqliteTable(
  'notes',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull().default(''),
    body: text('body').notNull().default(''),
    /**
     * Die Formatierung von `body` als JSON – Fett, Farben, Grössen,
     * Aufzählungen –, null für reinen Text. Steht neben dem Text statt darin:
     * `body` bleibt lesbar, durchsuchbar und für eine ältere App dasselbe wie
     * vorher (siehe richtext.ts im geteilten Paket).
     */
    bodyRich: text('body_rich'),
    /**
     * 'text' oder 'liste'. Bei einer Liste steht in `body` je Zeile ein
     * Eintrag mit vorangestelltem `[ ]` oder `[x]` – siehe parseChecklist im
     * geteilten Paket.
     */
    kind: text('kind').notNull().default('text'),
    /**
     * Zu welcher App die Notiz gehört: 'manager' (der Haushalt) oder 'docbase'
     * (die medizinische Sammlung). Dieselbe Spalte wie bei den Dokumenten und
     * mit derselben Wirkung – die beiden Listen begegnen einander nirgends.
     */
    bereich: text('bereich').notNull().default('manager'),
    /**
     * Die Schublade, in der die Notiz liegt – null heisst unsortiert.
     *
     * Gefragt wird danach nur in der DocBase: Dort steht die Notiz zwischen
     * den Dokumenten und muss deshalb demselben Kategorienfilter folgen wie
     * sie. `set null` wie bei den Dokumenten: Eine gelöschte Kategorie nimmt
     * nicht mit, was darin lag.
     */
    categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
    /** Angeheftete stehen immer oben. */
    pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
    /**
     * false heisst „nur für mich": Die Notiz sieht nur, wer sie angelegt hat.
     * Der Standard, weil sich Geteiltes freigeben lässt, aber nichts
     * ungeschehen macht, was schon jemand gelesen hat.
     */
    shared: integer('shared', { mode: 'boolean' }).notNull().default(false),
    color: text('color').notNull().default('default'),
    /**
     * Der Platz in der eigenen Reihenfolge – kleiner heisst weiter oben.
     *
     * Bestehende Notizen stehen alle auf 0 und ordnen sich dann wie bisher nach
     * dem letzten Bearbeiten; erst wer verschiebt, gibt ihnen eigene Plätze.
     * Eine neue Notiz kommt vor alle anderen.
     */
    sortOrder: integer('sort_order').notNull().default(0),
    /**
     * Gelöscht – aber noch zurückzuholen. „Rückgängig" nach dem Löschen holt
     * die Notiz samt ihren Dateien zurück; nach 30 Tagen räumt der Server sie
     * endgültig weg (siehe index.ts). Dieselbe Frist wie beim Papierkorb der
     * Dokumente.
     */
    deletedAt: text('deleted_at'),

    /** Titel und Text vereinheitlicht – dieselbe Suchlogik wie bei Dokumenten. */
    searchText: text('search_text').notNull().default(''),

    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => [
    index('notes_pinned_idx').on(table.pinned, table.updatedAt),
    index('notes_search_idx').on(table.searchText),
    // Wie bei den Dokumenten filtert jede Abfrage zuerst nach der App.
    index('notes_bereich_idx').on(table.bereich),
    index('notes_category_idx').on(table.categoryId),
    // Jede Abfrage filtert danach, wem die Notiz gehört und ob sie geteilt ist.
    index('notes_visibility_idx').on(table.createdBy, table.shared),
    // Das Aufräumen fragt nach „gelöscht und älter als 30 Tage".
    index('notes_deleted_at_idx').on(table.deletedAt),
  ],
)

export type NoteRow = typeof notes.$inferSelect

/**
 * Dateien, die in einer Notiz stehen – das Foto der Wandtafel, das PDF zum
 * Rezept. Sie gehören zur Notiz und nicht in die Ablage: In den Dokumenten
 * tauchen sie nicht auf, und mit der Notiz verschwinden sie.
 *
 * Hochgeladen wird, bevor die Notiz gespeichert ist – beim Einfügen gibt es
 * sie womöglich noch gar nicht. `note_id` ist deshalb zunächst leer und wird
 * gesetzt, sobald eine Notiz gespeichert wird, deren Text die Datei nennt.
 * Was einen Tag lang ohne Notiz bleibt, räumt der Server weg (siehe index.ts).
 */
export const noteFiles = sqliteTable(
  'note_files',
  {
    id: text('id').primaryKey(),
    /** In welcher Ablage die Datei liegt – wie bei den Dokumenten. */
    bereich: text('bereich').notNull().default('manager'),
    noteId: text('note_id').references(() => notes.id, { onDelete: 'set null' }),
    /** Der Name, unter dem sie ankam – für Anzeige und Herunterladen. */
    filename: text('filename').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    /** Relativ zur Ablage des Bereichs, lesbar wie bei den Dokumenten. */
    storagePath: text('storage_path').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => [
    // Nach der Notiz fragen das Löschen und das Zuordnen, nach „ohne Notiz,
    // älter als ein Tag" das Aufräumen – beides beantwortet derselbe Index.
    index('note_files_note_idx').on(table.noteId, table.createdAt),
  ],
)

export type NoteFileRow = typeof noteFiles.$inferSelect

/**
 * Die Steuern je Steuerjahr – eine Zeile je Betrag, etwa Bundessteuer und
 * Staats- und Gemeindesteuer. Verrechenbar ist ein Zehntel ihrer Summe; wann,
 * entscheidet sich bei jeder Zahlung.
 *
 * Löst `finance_years` ab, das genau einen Steuerbetrag je Jahr kannte.
 */
export const taxEntries = sqliteTable(
  'tax_entries',
  {
    id: text('id').primaryKey(),
    /** Das Steuerjahr, für das der Betrag geschuldet ist. */
    year: integer('year').notNull(),
    /** z. B. „Bundessteuer". Leer, wenn der Betrag keinen Namen braucht. */
    label: text('label').notNull().default(''),
    amountCents: integer('amount_cents').notNull(),
    /**
     * Die Reihenfolge im Fenster. Gespeichert wird das Jahr in einem Zug –
     * alle Zeilen tragen denselben Zeitstempel, der deshalb keine Ordnung hält.
     */
    position: integer('position').notNull().default(0),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => [index('tax_entries_year_idx').on(table.year)],
)

export type TaxEntryRow = typeof taxEntries.$inferSelect

/**
 * Die Kosten der Krankenkasse je Jahr – eine Zeile je Betrag, etwa die
 * Prämien und die Franchise. Gebaut und verrechnet wie die Steuern in
 * `tax_entries`: Sie mindern das Einkommen, auf das der Zehnte gerechnet
 * wird; verrechenbar ist ein Zehntel ihrer Summe, wann, entscheidet sich bei
 * jeder Zahlung.
 *
 * Eine eigene Tabelle statt einer Spalte „Art" in `tax_entries`: So bleiben
 * die Steuern, wie sie sind – samt der Antwort, die die App auf den Telefonen
 * liest –, und die Migration legt nur Neues an, statt Bestehendes umzubauen.
 */
export const healthInsuranceEntries = sqliteTable(
  'health_insurance_entries',
  {
    id: text('id').primaryKey(),
    /** Das Jahr, für das die Kosten angefallen sind. */
    year: integer('year').notNull(),
    /** z. B. „Prämien". Leer, wenn der Betrag keinen Namen braucht. */
    label: text('label').notNull().default(''),
    amountCents: integer('amount_cents').notNull(),
    /** Die Reihenfolge im Fenster – wie bei den Steuern. */
    position: integer('position').notNull().default(0),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => [index('health_insurance_entries_year_idx').on(table.year)],
)

export type HealthInsuranceEntryRow = typeof healthInsuranceEntries.$inferSelect

/**
 * Die Einzahlungen in die Säule 3a je Jahr – eine Zeile je Betrag, etwa je
 * Konto oder Person. Gebaut und verrechnet wie die Steuern und die
 * Krankenkasse: Sie mindern das Einkommen, auf das der Zehnte gerechnet wird;
 * verrechenbar ist ein Zehntel ihrer Summe, wann, entscheidet sich bei jeder
 * Zahlung.
 */
export const pillar3aEntries = sqliteTable(
  'pillar3a_entries',
  {
    id: text('id').primaryKey(),
    /** Das Jahr, für das eingezahlt wurde. */
    year: integer('year').notNull(),
    /** z. B. „Einzahlung". Leer, wenn der Betrag keinen Namen braucht. */
    label: text('label').notNull().default(''),
    amountCents: integer('amount_cents').notNull(),
    /** Die Reihenfolge im Fenster – wie bei den Steuern. */
    position: integer('position').notNull().default(0),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => [index('pillar3a_entries_year_idx').on(table.year)],
)

export type Pillar3aEntryRow = typeof pillar3aEntries.$inferSelect

/**
 * Einnahmen, eine Zeile je Person und Monat – plus optional weitere Zeilen
 * für Bonus, Nebenverdienst und Ähnliches.
 */
export const incomeEntries = sqliteTable(
  'income_entries',
  {
    id: text('id').primaryKey(),
    year: integer('year').notNull(),
    month: integer('month').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Leer für den normalen Lohn, sonst z. B. „Bonus". */
    label: text('label').notNull().default(''),
    amountCents: integer('amount_cents').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => [index('income_entries_year_month_idx').on(table.year, table.month)],
)

export type IncomeEntryRow = typeof incomeEntries.$inferSelect

/**
 * Geleistete Zahlungen: Zehnter, Fastopfer, weitere Spenden. `covers_months`
 * hält fest, welche Monate die Zahlung abrechnet – daraus ergibt sich die
 * Antwort auf „welche Monate haben wir abgerechnet?".
 */
export const donations = sqliteTable(
  'donations',
  {
    id: text('id').primaryKey(),
    year: integer('year').notNull(),
    kind: text('kind').notNull(),
    amountCents: integer('amount_cents').notNull(),
    /** Zahltag als ISO-Datum ohne Zeit – die Uhrzeit spielt hier keine Rolle. */
    paidOn: text('paid_on').notNull(),
    /**
     * Die abgerechneten Monate als '3,4,5'. Eine eigene Tabelle für höchstens
     * zwölf Zahlen je Zeile wäre Ballast: Es wird nie nach einem einzelnen
     * Monat gesucht, sondern immer die ganze Zahlung geladen.
     */
    coversMonths: text('covers_months').notNull().default(''),
    /**
     * Nur beim Zehnten: wie viel Steuerguthaben diese Zahlung verrechnet. Aus
     * welchen Steuerjahren es stammt, steht in `donation_tax_credits`.
     */
    taxAppliedCents: integer('tax_applied_cents').notNull().default(0),
    /**
     * Nur beim Zehnten: wie viel Guthaben aus der Krankenkasse diese Zahlung
     * verrechnet. Aus welchen Jahren es stammt, steht in
     * `donation_health_insurance_credits`.
     */
    healthInsuranceAppliedCents: integer('health_insurance_applied_cents').notNull().default(0),
    /**
     * Nur beim Zehnten: wie viel Guthaben aus der Säule 3a diese Zahlung
     * verrechnet. Aus welchen Jahren es stammt, steht in
     * `donation_pillar3a_credits`.
     */
    pillar3aAppliedCents: integer('pillar3a_applied_cents').notNull().default(0),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => [index('donations_year_kind_idx').on(table.year, table.kind)],
)

export type DonationRow = typeof donations.$inferSelect

/**
 * Aus welchem Steuerjahr das Guthaben stammt, das eine Zahlung verrechnet –
 * eine Zeile je Zahlung und Steuerjahr. Die Summe steht zusätzlich in
 * `donations.tax_applied_cents`; beides entsteht im selben Zug und ändert
 * sich danach nicht mehr.
 *
 * Anders als die Monate in `covers_months` eine eigene Tabelle: Hier wird
 * über alle Zahlungen aller Jahre zusammengezählt, was aus einem Steuerjahr
 * schon verrechnet ist. Eine gelöschte Zahlung nimmt ihre Zeilen mit und gibt
 * das Guthaben damit wieder frei.
 */
export const donationTaxCredits = sqliteTable(
  'donation_tax_credits',
  {
    donationId: text('donation_id')
      .notNull()
      .references(() => donations.id, { onDelete: 'cascade' }),
    taxYear: integer('tax_year').notNull(),
    amountCents: integer('amount_cents').notNull(),
  },
  (table) => [primaryKey({ columns: [table.donationId, table.taxYear] })],
)

export type DonationTaxCreditRow = typeof donationTaxCredits.$inferSelect

/**
 * Aus welchem Jahr der Krankenkasse das verrechnete Guthaben einer Zahlung
 * stammt – eine Zeile je Zahlung und Jahr, wie `donation_tax_credits`. Die
 * Summe steht zusätzlich in `donations.health_insurance_applied_cents`. Eine
 * gelöschte Zahlung nimmt ihre Zeilen mit und gibt das Guthaben wieder frei.
 */
export const donationHealthInsuranceCredits = sqliteTable(
  'donation_health_insurance_credits',
  {
    donationId: text('donation_id')
      .notNull()
      .references(() => donations.id, { onDelete: 'cascade' }),
    year: integer('year').notNull(),
    amountCents: integer('amount_cents').notNull(),
  },
  (table) => [primaryKey({ columns: [table.donationId, table.year] })],
)

export type DonationHealthInsuranceCreditRow = typeof donationHealthInsuranceCredits.$inferSelect

/**
 * Aus welchem Jahr der Säule 3a das verrechnete Guthaben einer Zahlung
 * stammt – eine Zeile je Zahlung und Jahr, wie `donation_tax_credits`. Die
 * Summe steht zusätzlich in `donations.pillar3a_applied_cents`. Eine gelöschte
 * Zahlung nimmt ihre Zeilen mit und gibt das Guthaben wieder frei.
 */
export const donationPillar3aCredits = sqliteTable(
  'donation_pillar3a_credits',
  {
    donationId: text('donation_id')
      .notNull()
      .references(() => donations.id, { onDelete: 'cascade' }),
    year: integer('year').notNull(),
    amountCents: integer('amount_cents').notNull(),
  },
  (table) => [primaryKey({ columns: [table.donationId, table.year] })],
)

export type DonationPillar3aCreditRow = typeof donationPillar3aCredits.$inferSelect

/**
 * Rechnungen der Energie- und Wasserversorgung – je Zeile eine Rechnung.
 *
 * Der Versorger stellt zwei Arten: eine für den Strom und eine für Wasser,
 * Abwasser und Kehricht zusammen. Die zweite trägt drei Sparten auf einem
 * Beleg. Deshalb steht hier die Rechnung und nicht die Sparte: Akontoabzug und
 * Rechnungsbetrag gelten für den ganzen Beleg, und wer sie je Sparte
 * aufteilte, müsste dafür einen Verteilschlüssel erfinden, den es nicht gibt.
 *
 * Die Kennzahlen (Verbrauch, Ø Preis, Trend) werden bewusst nicht mitgespeichert,
 * sondern bei jeder Abfrage gerechnet. Sie hängen an einer Formel, die sich noch
 * ändern kann; gespeicherte Zwischenergebnisse wären beim ersten Nachdenken über
 * den Preis pro Einheit veraltet, ohne dass es jemand merkt.
 */
export const utilityBills = sqliteTable(
  'utility_bills',
  {
    id: text('id').primaryKey(),
    /** 'abrechnung' (mit Verbrauch) oder 'akonto' (blosse Vorauszahlung). */
    kind: text('kind').notNull().default('abrechnung'),
    /**
     * Die Nummer auf der Rechnung. Eindeutig, damit dasselbe PDF nicht zweimal
     * in der Auswertung landet – beim Import ist ein zweiter Anlauf mit
     * derselben Datei der Normalfall, nicht die Ausnahme.
     */
    invoiceNumber: text('invoice_number').notNull().unique(),
    invoiceDate: text('invoice_date').notNull(),
    /** Die abgerechnete Periode – sie und nicht das Rechnungsdatum ordnet ein. */
    periodStart: text('period_start').notNull(),
    periodEnd: text('period_end').notNull(),

    customerNumber: text('customer_number'),

    /**
     * Die Sparten als JSON: je Eintrag Total, Zählerablesungen, Positionen und
     * – beim Strom – die drei Kostenblöcke. Höchstens eine Handvoll Einträge,
     * die nur zusammen mit ihrer Rechnung gelesen werden; eigene Tabellen dafür
     * wären Verknüpfungen ohne Nutzen.
     */
    sections: text('sections').notNull().default('[]'),

    /** Zwischentotal: die Kosten der Periode, vor dem Akontoabzug. */
    subtotalCents: integer('subtotal_cents').notNull().default(0),
    /** Abgezogene Akontozahlungen, positiv gespeichert. */
    prepaidCents: integer('prepaid_cents').notNull().default(0),
    /** Rechnungsbetrag inkl. MWST – was zu überweisen war. */
    totalCents: integer('total_cents').notNull().default(0),
    vatCents: integer('vat_cents').notNull().default(0),

    /**
     * Das abgelegte PDF in den Dokumenten.
     *
     * `set null`: Wer ein Dokument aus der Ablage entfernt, wollte die Datei
     * loswerden – nicht die Auswertung, die längst aus Zahlen besteht.
     */
    documentId: text('document_id').references(() => documents.id, { onDelete: 'set null' }),
    /** Dateiname des importierten PDFs. Leer bei Eingabe von Hand. */
    sourceFile: text('source_file'),
    note: text('note').notNull().default(''),

    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => [
    // Jede Auswertung geht der Reihe nach durch die Perioden.
    index('utility_bills_period_idx').on(table.periodStart),
    index('utility_bills_kind_idx').on(table.kind),
  ],
)

export type UtilityBillRow = typeof utilityBills.$inferSelect
export type NewUtilityBillRow = typeof utilityBills.$inferInsert

/**
 * Was für die ganze Hypothek gilt: Liegenschaftswert, Ausgangslage der
 * Amortisation, Übertrag aus der eigenen Tabelle und der Referenzzins der
 * SARON-Hypotheken. Genau eine Zeile – `id` ist immer 'haus'.
 *
 * Eine eigene Tabelle statt Spalten an den Hypotheken: Der SARON gilt für alle
 * SARON-Hypotheken zugleich, und der Betrag, von dem aus amortisiert wird,
 * bleibt stehen, auch wenn einzelne Hypotheken auslaufen und ersetzt werden.
 */
export const mortgageSettings = sqliteTable('mortgage_settings', {
  id: text('id').primaryKey(),
  propertyValueCents: integer('property_value_cents').notNull().default(0),
  mortgageTotalCents: integer('mortgage_total_cents').notNull().default(0),
  firstMortgageCents: integer('first_mortgage_cents').notNull().default(0),
  amortizationPerYearCents: integer('amortization_per_year_cents').notNull().default(0),
  /** Bereits amortisiert, bevor hier erfasst wurde. */
  carriedOverCents: integer('carried_over_cents').notNull().default(0),
  /** Stichtag des Übertrags – ab dem Tag danach zählen die einzelnen Tranchen. */
  carriedOverDate: text('carried_over_date'),
  /** In Tausendstelprozent: 0.125 % → 125. */
  referenceRateMillipercent: integer('reference_rate_millipercent').notNull().default(0),
  updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: text('updated_at').notNull().default(now),
})

export type MortgageSettingsRow = typeof mortgageSettings.$inferSelect

/**
 * Die einzelnen Hypotheken – je Vertrag eine Zeile, Festhypothek oder
 * SARON-Hypothek.
 *
 * Abgelaufene bleiben stehen: An ihnen hängen die bezahlten Zinsen der
 * Quartale, in denen sie liefen.
 */
export const mortgageLoans = sqliteTable(
  'mortgage_loans',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /** 'fest' oder 'saron'. */
    kind: text('kind').notNull().default('fest'),
    amountCents: integer('amount_cents').notNull(),
    /** Fester Zinssatz bzw. Marge der SARON-Hypothek, in Tausendstelprozent. */
    rateMillipercent: integer('rate_millipercent').notNull().default(0),
    startDate: text('start_date').notNull(),
    /** „Laufzeit bis" – null bei einer SARON-Hypothek ohne festes Ende. */
    endDate: text('end_date'),
    note: text('note').notNull().default(''),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => [index('mortgage_loans_start_idx').on(table.startDate)],
)

export type MortgageLoanRow = typeof mortgageLoans.$inferSelect

/**
 * Die bezahlten Zinsen – eine Zeile je Hypothek und Quartal.
 *
 * `cascade`: Wer eine Hypothek löscht, weil sie falsch erfasst war, will nicht
 * Zinsen behalten, die zu keinem Vertrag mehr gehören. Das Fenster sagt vorher,
 * wie viele Quartale mitgehen.
 */
export const mortgageInterest = sqliteTable(
  'mortgage_interest',
  {
    loanId: text('loan_id')
      .notNull()
      .references(() => mortgageLoans.id, { onDelete: 'cascade' }),
    year: integer('year').notNull(),
    quarter: integer('quarter').notNull(),
    amountCents: integer('amount_cents').notNull(),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => [
    primaryKey({ columns: [table.loanId, table.year, table.quarter] }),
    // Gespeichert wird je Quartal: alles dieses Quartals weg, das Neue hinein.
    index('mortgage_interest_quarter_idx').on(table.year, table.quarter),
  ],
)

export type MortgageInterestRow = typeof mortgageInterest.$inferSelect

/**
 * Die Amortisation, eine Zeile je Tranche. `year` ist das Jahr, für das sie
 * zählt – nicht zwingend das des Zahltags.
 */
export const mortgageAmortizations = sqliteTable(
  'mortgage_amortizations',
  {
    id: text('id').primaryKey(),
    year: integer('year').notNull(),
    paidOn: text('paid_on').notNull(),
    amountCents: integer('amount_cents').notNull(),
    note: text('note').notNull().default(''),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => [index('mortgage_amortizations_year_idx').on(table.year, table.paidOn)],
)

export type MortgageAmortizationRow = typeof mortgageAmortizations.$inferSelect

// --------------------------------------------------------------- Putzhilfe

/**
 * Die Arbeitgeberin der Putzhilfe – genau eine Zeile, `id` ist immer
 * 'haushalt'. Ihre Angaben stehen auf jeder Lohnabrechnung und im Vertrag.
 */
export const putzhilfeArbeitgeber = sqliteTable('putzhilfe_arbeitgeber', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  strasse: text('strasse').notNull().default(''),
  plzOrt: text('plz_ort').notNull().default(''),
  telefon: text('telefon').notNull().default(''),
  email: text('email').notNull().default(''),
  /** Abrechnungsnummer bei der Ausgleichskasse des Kantons Bern. */
  abrechnungsnummer: text('abrechnungsnummer').notNull().default(''),
  updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: text('updated_at').notNull().default(now),
})

export type PutzhilfeArbeitgeberRow = typeof putzhilfeArbeitgeber.$inferSelect

/**
 * Die Angestellten – in der Regel eine Person. Wer geht, bekommt ein
 * Austrittsdatum und bleibt stehen: An ihr hängen die Abrechnungen.
 */
export const putzhilfeAngestellte = sqliteTable('putzhilfe_angestellte', {
  id: text('id').primaryKey(),
  vorname: text('vorname').notNull(),
  nachname: text('nachname').notNull(),
  strasse: text('strasse').notNull().default(''),
  plzOrt: text('plz_ort').notNull().default(''),
  geburtsdatum: text('geburtsdatum'),
  /** Nur die 13 Ziffern; formatiert wird beim Anzeigen. */
  ahvNummer: text('ahv_nummer').notNull().default(''),
  nationalitaet: text('nationalitaet').notNull().default(''),
  ausweis: text('ausweis').notNull().default('CH'),
  ausweisGueltigBis: text('ausweis_gueltig_bis'),
  bewilligungGemeldetAm: text('bewilligung_gemeldet_am'),
  /** Ohne Leerzeichen, in Grossbuchstaben. */
  iban: text('iban').notNull().default(''),
  telefon: text('telefon').notNull().default(''),
  email: text('email').notNull().default(''),
  eintritt: text('eintritt').notNull(),
  austritt: text('austritt'),
  ferienWochen: integer('ferien_wochen').notNull().default(4),
  nbuPflichtig: integer('nbu_pflichtig', { mode: 'boolean' }).notNull().default(false),
  /**
   * Die Stundenlöhne mit ihrem Gültigkeitsbeginn, als JSON. Eine Handvoll
   * Einträge über die Jahre, die nur zusammen mit der Person gelesen werden.
   */
  lohnsaetze: text('lohnsaetze').notNull().default('[]'),
  taetigkeit: text('taetigkeit').notNull().default(''),
  pensum: text('pensum').notNull().default(''),
  einsatzzeiten: text('einsatzzeiten').notNull().default(''),
  probezeitMonate: integer('probezeit_monate').notNull().default(1),
  notiz: text('notiz').notNull().default(''),
  /**
   * Der zuletzt abgelegte Arbeitsvertrag. `set null`: Wer ihn in der Ablage
   * löscht, verliert den Verweis, nicht die Person.
   */
  vertragDocumentId: text('vertrag_document_id').references(() => documents.id, {
    onDelete: 'set null',
  }),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: text('created_at').notNull().default(now),
  updatedAt: text('updated_at').notNull().default(now),
})

export type PutzhilfeAngestellteRow = typeof putzhilfeAngestellte.$inferSelect

/**
 * Die Sätze eines Jahres, wo sie von denen des Merkblatts abweichen oder ein
 * neues Jahr beginnt. Alle in Tausendstelprozent, die VAV-Grenze in Rappen.
 */
export const putzhilfeSaetze = sqliteTable('putzhilfe_saetze', {
  year: integer('year').primaryKey(),
  ahvAn: integer('ahv_an').notNull(),
  ahvAg: integer('ahv_ag').notNull(),
  alvAn: integer('alv_an').notNull(),
  alvAg: integer('alv_ag').notNull(),
  fakAg: integer('fak_ag').notNull(),
  bu: integer('bu').notNull(),
  nbu: integer('nbu').notNull(),
  quellensteuer: integer('quellensteuer').notNull(),
  vavGrenzeCents: integer('vav_grenze_cents').notNull(),
  updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: text('updated_at').notNull().default(now),
})

export type PutzhilfeSaetzeRow = typeof putzhilfeSaetze.$inferSelect

/**
 * Die Einsätze: ein Tag, eine Dauer. Gerechnet wird alles andere.
 *
 * `cascade`: Eine Person lässt sich nur löschen, solange kein Monat
 * abgeschlossen ist – ihre Einsätze gehen dann mit.
 */
export const putzhilfeEinsaetze = sqliteTable(
  'putzhilfe_einsaetze',
  {
    id: text('id').primaryKey(),
    angestellteId: text('angestellte_id')
      .notNull()
      .references(() => putzhilfeAngestellte.id, { onDelete: 'cascade' }),
    datum: text('datum').notNull(),
    minuten: integer('minuten').notNull(),
    /** 'arbeit', 'ausfall' (abgesagt, bezahlt) oder 'krank'. */
    art: text('art').notNull().default('arbeit'),
    spesenCents: integer('spesen_cents').notNull().default(0),
    notiz: text('notiz').notNull().default(''),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => [index('putzhilfe_einsaetze_datum_idx').on(table.angestellteId, table.datum)],
)

export type PutzhilfeEinsatzRow = typeof putzhilfeEinsaetze.$inferSelect

/**
 * Die abgeschlossenen Monate. Jede Zeile hält die Abrechnung fest, wie sie
 * am Tag des Abschlusses war – samt Arbeitgeberin und Person, als JSON. Eine
 * spätere Änderung an Sätzen, Adresse oder Einsätzen ändert keinen Lohn, der
 * schon überwiesen ist.
 *
 * Ohne `cascade` an der Person: Eine abgerechnete Anstellung verschwindet
 * nicht mit einem Klick.
 */
export const putzhilfeAbschluesse = sqliteTable(
  'putzhilfe_abschluesse',
  {
    id: text('id').primaryKey(),
    angestellteId: text('angestellte_id')
      .notNull()
      .references(() => putzhilfeAngestellte.id),
    year: integer('year').notNull(),
    month: integer('month').notNull(),
    abrechnung: text('abrechnung').notNull(),
    arbeitgeber: text('arbeitgeber').notNull(),
    person: text('person').notNull(),
    auszahlungCents: integer('auszahlung_cents').notNull(),
    bezahltAm: text('bezahlt_am'),
    /** Die abgelegte Lohnabrechnung als PDF. */
    documentId: text('document_id').references(() => documents.id, { onDelete: 'set null' }),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => [
    uniqueIndex('putzhilfe_abschluesse_monat_idx').on(table.angestellteId, table.year, table.month),
  ],
)

export type PutzhilfeAbschlussRow = typeof putzhilfeAbschluesse.$inferSelect

/** Was je Jahr mit der Ausgleichskasse abgerechnet ist: Lohnmeldung und Rechnung. */
export const putzhilfeJahre = sqliteTable('putzhilfe_jahre', {
  year: integer('year').primaryKey(),
  gemeldetAm: text('gemeldet_am'),
  rechnungCents: integer('rechnung_cents'),
  rechnungBezahltAm: text('rechnung_bezahlt_am'),
  /** Die zuletzt abgelegte Jahresabrechnung. */
  documentId: text('document_id').references(() => documents.id, { onDelete: 'set null' }),
  updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: text('updated_at').notNull().default(now),
})

export type PutzhilfeJahrRow = typeof putzhilfeJahre.$inferSelect

/**
 * Telefone mit der Widget-App („Manager Widget", siehe android/README.md).
 *
 * Ein Widget auf dem Startbildschirm hat keine Sitzung: Es läuft ausserhalb
 * von Chrome und sieht dessen Cookie nicht. Es bekommt deshalb beim Verbinden
 * einen eigenen Schlüssel, der nur für `/api/widget/*` gilt – Einkaufsliste
 * und Notizen des Haushalts, nicht die Ablage und nicht die DocBase. Dem KI
 * Assistenten kann es damit Aufträge abgeben, aber keine ausführen. Wie bei
 * den Sitzungen liegt nur sein SHA-256-Hash hier.
 *
 * Er läuft nicht ab: Ein Widget, das nach den Ferien plötzlich „Bitte neu
 * verbinden" zeigt, wäre lästiger als nützlich. Dafür lässt er sich im
 * Profilmenü unter „Widgets" jederzeit trennen.
 */
export const widgetGeraete = sqliteTable(
  'widget_geraete',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Wie das Telefon sich meldet, etwa „Google Pixel 8" – zum Wiedererkennen. */
    name: text('name').notNull().default(''),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: text('created_at').notNull().default(now),
    /** Höchstens stündlich nachgeführt – sonst schriebe jeder Abruf in die Datenbank. */
    lastUsedAt: text('last_used_at'),
  },
  (table) => [index('widget_geraete_user_id_idx').on(table.userId)],
)

export type WidgetGeraetRow = typeof widgetGeraete.$inferSelect

/**
 * Das laufende Gespräch mit dem KI Assistenten – höchstens eines je Person und
 * Bereich.
 *
 * `bereich` entscheidet, was der Assistent darin darf: Ein Gespräch der DocBase
 * sieht und ändert nur die Sammlung, eines des Haushalts nur den Haushalt. Er
 * steht hier und nicht in der Anfrage, damit auch eine später bestätigte Karte
 * dort bleibt, wo sie entstanden ist.
 *
 * Es liegt auf dem Server und nicht auf dem Gerät: Ein Auftrag wie „Leg diese
 * vier Dokumente ab" läuft auch dann zu Ende, wenn das Telefon dazwischen in
 * die Tasche wandert, und die Antwort steht nachher auf jedem Gerät. „Neues
 * Gespräch" löscht die Zeile samt Aktionen und hochgeladenen Dateien, sonst
 * erledigt es das stündliche Aufräumen (siehe ki/gespraech.ts).
 *
 * `nachrichten` ist das Gespräch, wie es zum Anbieter geht – nur stehen statt
 * der Dateien Platzhalter darin, damit nicht jede Runde ein PDF als Base64
 * durch die Datenbank wandert. `verlauf` ist, was die App anzeigt.
 */
export const kiGespraeche = sqliteTable(
  'ki_gespraeche',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bereich: text('bereich').notNull().default('manager'),
    nachrichten: text('nachrichten').notNull().default('[]'),
    verlauf: text('verlauf').notNull().default('[]'),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => [uniqueIndex('ki_gespraeche_platz_idx').on(table.userId, table.bereich)],
)

export type KiGespraechRow = typeof kiGespraeche.$inferSelect

/**
 * Was der Assistent getan hat oder tun möchte – die Karten im Gespräch.
 *
 * `eingabe` ist der Auftrag, wie die KI ihn formuliert hat. Bestätigt jemand
 * einen Vorschlag, wird genau das ausgeführt und nichts, was der Browser
 * mitschickt. `rueckgaengig` sind die Aufrufe, die es wieder aufheben.
 */
export const kiAktionen = sqliteTable(
  'ki_aktionen',
  {
    id: text('id').primaryKey(),
    gespraechId: text('gespraech_id')
      .notNull()
      .references(() => kiGespraeche.id, { onDelete: 'cascade' }),
    /** Die Nummer im Gespräch: „V3". */
    nr: integer('nr').notNull(),
    werkzeug: text('werkzeug').notNull(),
    eingabe: text('eingabe').notNull(),
    titel: text('titel').notNull(),
    zeilen: text('zeilen').notNull().default('[]'),
    status: text('status').notNull().default('offen'),
    meldung: text('meldung'),
    /** Kennung dessen, was entstanden ist – so kann ein Dokument in eine eben angelegte Kategorie. */
    kennung: text('kennung'),
    /** Wohin die Karte führt, etwa `/dokumente/…`. */
    pfad: text('pfad'),
    /** Welche Ansichten der App danach veraltet sind. */
    betrifft: text('betrifft').notNull().default('[]'),
    rueckgaengig: text('rueckgaengig'),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => [uniqueIndex('ki_aktionen_nr_idx').on(table.gespraechId, table.nr)],
)

export type KiAktionRow = typeof kiAktionen.$inferSelect

/**
 * Dateien, die im Gespräch hochgeladen wurden. Das Original liegt in der Ablage
 * des Bereichs unter `.ki`, bis es jemand ablegen lässt oder das Gespräch endet.
 */
export const kiDateien = sqliteTable(
  'ki_dateien',
  {
    id: text('id').primaryKey(),
    gespraechId: text('gespraech_id')
      .notNull()
      .references(() => kiGespraeche.id, { onDelete: 'cascade' }),
    /** Der des Gesprächs – er bestimmt, in welchem Ordner die Datei liegt. */
    bereich: text('bereich').notNull().default('manager'),
    /** Die Nummer im Gespräch: „D1". */
    nr: integer('nr').notNull(),
    name: text('name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    /** Verkleinerte Fassungen für die KI, vom Browser gerechnet – nur bei Bildern. */
    bilder: integer('bilder').notNull().default(0),
    /** Wie viele Tokens ein PDF braucht, einmal beim Anbieter gezählt. */
    tokens: integer('tokens'),
    /** Zu welcher Frage sie gehört; null, solange noch keine gestellt ist. */
    frageId: text('frage_id'),
    documentId: text('document_id').references(() => documents.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => [uniqueIndex('ki_dateien_nr_idx').on(table.gespraechId, table.nr)],
)

export type KiDateiRow = typeof kiDateien.$inferSelect

/** Was die KI je Monat gekostet hat, in Mikro-Dollar – für das Monatslimit. */
export const kiVerbrauch = sqliteTable('ki_verbrauch', {
  /** „2026-12", in Schweizer Zeit. */
  monat: text('monat').primaryKey(),
  mikroDollar: integer('mikro_dollar').notNull().default(0),
})

/**
 * Eine einzige Zeile mit dem Zugang zur KI.
 *
 * Der Schlüssel liegt hier und nicht in der Umgebung des Containers:
 * Watchtower tauscht nur das Image, eine neue Umgebungsvariable verlangte
 * einen Eingriff auf dem NAS. Er ist mit dem Sitzungsgeheimnis verschlüsselt
 * – eine Kopie der Datenbank allein gibt ihn nicht her.
 */
export const kiEinstellungen = sqliteTable('ki_einstellungen', {
  id: integer('id').primaryKey(),
  schluessel: text('schluessel'),
  /** Warum die KI zuletzt nicht verfügbar war: guthaben, zugang, limit, modell. */
  ausGrund: text('aus_grund'),
  ausMeldung: text('aus_meldung'),
  ausSeit: text('aus_seit'),
  updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: text('updated_at').notNull().default(now),
})
