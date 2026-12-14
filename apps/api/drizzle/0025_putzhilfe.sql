CREATE TABLE `putzhilfe_abschluesse` (
	`id` text PRIMARY KEY NOT NULL,
	`angestellte_id` text NOT NULL,
	`year` integer NOT NULL,
	`month` integer NOT NULL,
	`abrechnung` text NOT NULL,
	`arbeitgeber` text NOT NULL,
	`person` text NOT NULL,
	`auszahlung_cents` integer NOT NULL,
	`bezahlt_am` text,
	`document_id` text,
	`created_by` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`angestellte_id`) REFERENCES `putzhilfe_angestellte`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `putzhilfe_abschluesse_monat_idx` ON `putzhilfe_abschluesse` (`angestellte_id`,`year`,`month`);--> statement-breakpoint
CREATE TABLE `putzhilfe_angestellte` (
	`id` text PRIMARY KEY NOT NULL,
	`vorname` text NOT NULL,
	`nachname` text NOT NULL,
	`strasse` text DEFAULT '' NOT NULL,
	`plz_ort` text DEFAULT '' NOT NULL,
	`geburtsdatum` text,
	`ahv_nummer` text DEFAULT '' NOT NULL,
	`nationalitaet` text DEFAULT '' NOT NULL,
	`ausweis` text DEFAULT 'CH' NOT NULL,
	`ausweis_gueltig_bis` text,
	`bewilligung_gemeldet_am` text,
	`iban` text DEFAULT '' NOT NULL,
	`telefon` text DEFAULT '' NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`eintritt` text NOT NULL,
	`austritt` text,
	`ferien_wochen` integer DEFAULT 4 NOT NULL,
	`nbu_pflichtig` integer DEFAULT false NOT NULL,
	`lohnsaetze` text DEFAULT '[]' NOT NULL,
	`taetigkeit` text DEFAULT '' NOT NULL,
	`pensum` text DEFAULT '' NOT NULL,
	`einsatzzeiten` text DEFAULT '' NOT NULL,
	`probezeit_monate` integer DEFAULT 1 NOT NULL,
	`notiz` text DEFAULT '' NOT NULL,
	`vertrag_document_id` text,
	`created_by` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`vertrag_document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `putzhilfe_arbeitgeber` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`strasse` text DEFAULT '' NOT NULL,
	`plz_ort` text DEFAULT '' NOT NULL,
	`telefon` text DEFAULT '' NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`abrechnungsnummer` text DEFAULT '' NOT NULL,
	`updated_by` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `putzhilfe_einsaetze` (
	`id` text PRIMARY KEY NOT NULL,
	`angestellte_id` text NOT NULL,
	`datum` text NOT NULL,
	`minuten` integer NOT NULL,
	`art` text DEFAULT 'arbeit' NOT NULL,
	`spesen_cents` integer DEFAULT 0 NOT NULL,
	`notiz` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`angestellte_id`) REFERENCES `putzhilfe_angestellte`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `putzhilfe_einsaetze_datum_idx` ON `putzhilfe_einsaetze` (`angestellte_id`,`datum`);--> statement-breakpoint
CREATE TABLE `putzhilfe_jahre` (
	`year` integer PRIMARY KEY NOT NULL,
	`gemeldet_am` text,
	`rechnung_cents` integer,
	`rechnung_bezahlt_am` text,
	`document_id` text,
	`updated_by` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `putzhilfe_saetze` (
	`year` integer PRIMARY KEY NOT NULL,
	`ahv_an` integer NOT NULL,
	`ahv_ag` integer NOT NULL,
	`alv_an` integer NOT NULL,
	`alv_ag` integer NOT NULL,
	`fak_ag` integer NOT NULL,
	`bu` integer NOT NULL,
	`nbu` integer NOT NULL,
	`quellensteuer` integer NOT NULL,
	`vav_grenze_cents` integer NOT NULL,
	`updated_by` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
